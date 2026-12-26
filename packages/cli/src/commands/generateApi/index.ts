import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'path';
import type { OpenAPIV3 } from 'openapi-types';
import pMap from 'p-map';
import { createLogger } from '../../shared';
import { ApiConfig, getConfig } from '../../shared/config';
import { promptApiConfigEnable } from '../../shared/promptConfigEnable';
import { asyncLocalStorage, type SwaggerParseState } from './context';
import { runCodeFormatter } from './formatter';
import { parseSwagger } from './parseSwagger';
import { generateApiRequestCode } from './requestCode';
import {
  createSharedTypesRegistry,
  generateSharedTypesCode,
  SHARED_TYPES_FILE_NAME,
  validateSharedTypesConfig,
} from './sharedTypes';

const log = createLogger('generateApi');

const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'patch'] as const;
const CODEGEN_CONCURRENCY = 10;

export { generateApiRequestCode } from './requestCode';
export { asyncLocalStorage } from './context';

function isPathInside(parent: string, child: string) {
  const relative = path.relative(parent, child);
  return !!relative && !relative.startsWith('..') && !path.isAbsolute(relative);
}

export function resolveOutputDir(cwd: string, output: string) {
  const resolvedCwd = path.resolve(cwd);
  const resolvedOutput = path.resolve(resolvedCwd, output);
  if (!isPathInside(resolvedCwd, resolvedOutput)) {
    throw new Error(`output must be inside cwd: ${output}`);
  }
  return resolvedOutput;
}

function sanitizeOutputSegment(segment: string) {
  // 文件名清洗需要匹配控制字符范围，属刻意用法
  // oxlint-disable-next-line no-control-regex
  const sanitized = segment.replace(/[<>:"\\|?*\u0000-\u001F]/g, '_');
  return sanitized === '.' || sanitized === '..' || sanitized.length === 0
    ? '_'
    : sanitized;
}

export function resolveOperationOutputPath(options: {
  outputDir: string;
  url: string;
  method: string;
  enableTs?: boolean;
}) {
  const outputDir = path.resolve(options.outputDir);
  const urlSegments = options.url
    .split('/')
    .filter(Boolean)
    .map(sanitizeOutputSegment);
  const fileName = `${sanitizeOutputSegment(options.method)}.${
    options.enableTs === false ? 'js' : 'ts'
  }`;
  const outputPath = path.resolve(outputDir, ...urlSegments, fileName);
  if (!isPathInside(outputDir, outputPath)) {
    throw new Error(`operation output escaped output dir: ${options.url}`);
  }
  return outputPath;
}

interface GenerateResult {
  hasPaths: boolean;
  generatedCount: number;
  skippedCount: number;
}

export function resolveSharedTypesImportPath(
  outputDir: string,
  operationOutputPath: string,
): string {
  const sharedFileWithoutExt = path.resolve(
    outputDir,
    SHARED_TYPES_FILE_NAME.replace(/\.ts$/, ''),
  );
  let relative = path
    .relative(path.dirname(operationOutputPath), sharedFileWithoutExt)
    .split(path.sep)
    .join('/');
  if (!relative.startsWith('.')) {
    relative = `./${relative}`;
  }
  return relative;
}

export async function generatePaths(
  apiConfig: ApiConfig,
  state: SwaggerParseState,
): Promise<GenerateResult> {
  validateSharedTypesConfig(apiConfig);

  const pathEntries = Object.entries(
    (state.parsed as OpenAPIV3.Document).paths ?? {},
  );
  if (!pathEntries.length) {
    log.error('%s 中没有可用的 paths，已跳过', apiConfig.swaggerJSONPath);
    return { hasPaths: false, generatedCount: 0, skippedCount: 0 };
  }

  const shouldExtractSharedTypes = Boolean(
    apiConfig.extractSharedTypes && apiConfig.enableTs !== false,
  );
  const sharedTypesRegistry = shouldExtractSharedTypes
    ? createSharedTypesRegistry(state.parsed)
    : undefined;
  const runState: SwaggerParseState = sharedTypesRegistry
    ? { ...state, sharedTypesRegistry }
    : state;

  let generatedCount = 0;
  let skippedCount = 0;
  await asyncLocalStorage.run(runState, () =>
    pMap(
      pathEntries,
      async ([url, pathItemObject]) => {
        if (!pathItemObject) {
          log.error('路径 %s 未定义 pathItemObject，已跳过', url);
          skippedCount++;
          return;
        }

        log.info('开始生成 %s', url);
        let generatedForUrl = 0;
        await pMap(
          HTTP_METHODS,
          async (method) => {
            const operationObject = pathItemObject[method];
            if (!operationObject) {
              return;
            }

            try {
              const outputPath = resolveOperationOutputPath({
                outputDir: apiConfig.output!,
                url,
                method,
                enableTs: apiConfig.enableTs,
              });
              const sharedTypesImportPath = sharedTypesRegistry
                ? resolveSharedTypesImportPath(apiConfig.output!, outputPath)
                : undefined;
              const code = await generateApiRequestCode({
                url: url,
                method: method,
                operationObject: operationObject,
                pathItemParameters: pathItemObject.parameters,
                apiConfig,
                sharedTypesImportPath,
              });
              await fs.mkdir(path.dirname(outputPath), {
                recursive: true,
              });
              await fs.writeFile(outputPath, code);
              generatedCount++;
              generatedForUrl++;
            } catch (error) {
              skippedCount++;
              const message =
                error instanceof Error ? error.message : String(error);
              log.error(
                '%s %s 生成失败：%s',
                method.toUpperCase(),
                url,
                message,
              );
            }
          },
          { concurrency: 1 },
        );
        if (generatedForUrl === 0) {
          log.info('路径 %s 未生成任何方法', url);
        }
      },
      { concurrency: CODEGEN_CONCURRENCY },
    ),
  );

  if (sharedTypesRegistry) {
    const sharedCode = generateSharedTypesCode(
      state.parsed,
      sharedTypesRegistry,
      apiConfig,
    );
    if (sharedCode) {
      await fs.mkdir(apiConfig.output!, { recursive: true });
      await fs.writeFile(
        path.resolve(apiConfig.output!, SHARED_TYPES_FILE_NAME),
        sharedCode,
      );
    }
  }

  return { hasPaths: true, generatedCount, skippedCount };
}

/** Generate into a sibling staging directory and retain the old output until
 * formatting and snapshot persistence have succeeded. The formatter still sees
 * the configured final output path, as it did before staging was introduced.
 */
async function generateOutput(apiConfig: ApiConfig, state: SwaggerParseState) {
  const output = apiConfig.output!;
  const parent = path.dirname(output);
  await fs.mkdir(parent, { recursive: true });
  const workDir = await fs.mkdtemp(path.join(parent, '.dune-codegen-'));
  const staged = path.join(workDir, 'next');
  const previous = path.join(workDir, 'previous');
  let previousMoved = false;
  let published = false;
  let preserveBackup = false;

  try {
    await fs.mkdir(staged);
    const result = await generatePaths({ ...apiConfig, output: staged }, state);
    if (!result.hasPaths || !result.generatedCount || result.skippedCount) {
      throw new Error(
        `未完整生成 API（成功 ${result.generatedCount} 个，跳过 ${result.skippedCount} 个）`,
      );
    }

    // Local input files may be inside the output directory, e.g. when
    // reproducing from a previously saved Swagger snapshot. Retain those
    // files in place rather than deleting them with obsolete generated code.
    const localInputs = state.parser.$refs
      .paths('file')
      .filter((file) => path.isAbsolute(file) && isPathInside(output, file))
      .map((file) => path.relative(output, file));

    try {
      await fs.rename(output, previous);
      previousMoved = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    await fs.rename(staged, output);
    published = true;

    if (!(await runCodeFormatter(apiConfig))) {
      throw new Error('格式化失败');
    }

    // Preserve local inputs and original remote JSON after formatting, so a
    // formatter cannot rewrite the source snapshot.
    for (const file of new Set(localInputs)) {
      const target = path.join(output, file);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.copyFile(
        path.join(previous, file),
        target,
        constants.COPYFILE_EXCL,
      );
    }
    if (state.remoteSwaggerSnapshot !== undefined) {
      await fs.writeFile(
        path.join(output, 'swagger.json'),
        state.remoteSwaggerSnapshot,
        { flag: 'wx' },
      );
    }
    if (state.remoteBundleSnapshot !== undefined) {
      await fs.writeFile(
        path.join(output, 'swagger.bundle.json'),
        state.remoteBundleSnapshot,
        { flag: 'wx' },
      );
    }

    if (state.remoteSwaggerSnapshot !== undefined) {
      log.info('已保存 Swagger 快照 %s', path.join(output, 'swagger.json'));
    }
    if (state.remoteBundleSnapshot !== undefined) {
      log.info(
        '已保存 Swagger Bundle %s',
        path.join(output, 'swagger.bundle.json'),
      );
    }

    return result;
  } catch (error) {
    try {
      if (published) await fs.rm(output, { recursive: true, force: true });
      if (previousMoved) await fs.rename(previous, output);
    } catch (rollbackError) {
      // Never delete a backup if restoring it fails.
      preserveBackup = true;
      throw new Error(
        `生成失败（${String(error)}），恢复旧输出失败，请检查备份目录 ${workDir}: ${String(rollbackError)}`,
      );
    }
    throw error;
  } finally {
    if (!preserveBackup) {
      await fs.rm(workDir, { recursive: true, force: true }).catch((error) => {
        log.error('清理临时目录 %s 失败: %s', workDir, String(error));
      });
    }
  }
}

export async function generateApi() {
  const config = await getConfig();
  const selectedConfigs = await promptApiConfigEnable(config.api);
  const apiConfigs = selectedConfigs.filter((apiConfig) => {
    if (!apiConfig.output) {
      log.error('配置 %s 缺少 output，已跳过', apiConfig.swaggerJSONPath);
      return false;
    }
    return true;
  });
  const skippedConfigCount = selectedConfigs.length - apiConfigs.length;

  if (skippedConfigCount > 0) {
    log.info('由于缺少 output，跳过 %d 个配置', skippedConfigCount);
  }

  if (!apiConfigs.length) {
    log.info('没有需要生成的 API 配置，生成流程结束');
    return;
  }

  log.info('本次将生成 %d 个 API 配置', apiConfigs.length);

  let totalSuccessCount = 0;
  let totalFailedCount = 0;
  const startedAt = Date.now();

  const preparedConfigs: ApiConfig[] = [];
  const cwd = config.cwd ?? process.cwd();

  for (const apiConfig of apiConfigs) {
    try {
      validateSharedTypesConfig(apiConfig);
      preparedConfigs.push({
        ...apiConfig,
        output: resolveOutputDir(cwd, apiConfig.output!),
      });
    } catch (error) {
      totalFailedCount++;
      const message = error instanceof Error ? error.message : String(error);
      log.error('初始化输出目录 %s 失败：%s', apiConfig.output, message);
    }
  }

  // A directory belongs to a single API config. Sharing or nesting outputs
  // would make snapshot ownership ambiguous and could erase another API.
  const configuredOutputs = (config.api ?? []).flatMap((apiConfig) => {
    if (!apiConfig.output) return [];
    try {
      return [resolveOutputDir(cwd, apiConfig.output)];
    } catch {
      return [];
    }
  });
  const conflictingOutputs = new Set<string>();
  for (let i = 0; i < configuredOutputs.length; i++) {
    const first = configuredOutputs[i];
    for (const second of configuredOutputs.slice(i + 1)) {
      if (
        path.relative(first, second) === '' ||
        isPathInside(first, second) ||
        isPathInside(second, first)
      ) {
        conflictingOutputs.add(first);
        conflictingOutputs.add(second);
      }
    }
  }

  if (!preparedConfigs.length) {
    log.error('所有配置都初始化失败，生成流程结束');
    log.info(
      'generateApi Done，成功 %d 个，失败 %d 个，总耗时 %dms',
      totalSuccessCount,
      totalFailedCount,
      Date.now() - startedAt,
    );
    return;
  }

  for (const apiConfig of preparedConfigs) {
    if (conflictingOutputs.has(apiConfig.output!)) {
      totalFailedCount++;
      log.error('输出目录 %s 与其他 API 配置重叠，已跳过', apiConfig.output);
      continue;
    }
    try {
      // Download and parse before touching the existing output directory.
      const state = await parseSwagger(apiConfig);
      const result = await generateOutput(apiConfig, state);
      log.info(
        '%s 生成完成，共生成 %d 个请求，跳过 %d 个',
        apiConfig.swaggerJSONPath,
        result.generatedCount,
        result.skippedCount,
      );
      totalSuccessCount++;
    } catch (error) {
      totalFailedCount++;
      const message = error instanceof Error ? error.message : String(error);
      log.error('生成 %s 失败：%s', apiConfig.swaggerJSONPath, message);
    }
  }

  log.info(
    'generateApi Done，成功 %d 个，失败 %d 个，总耗时 %dms',
    totalSuccessCount,
    totalFailedCount,
    Date.now() - startedAt,
  );
}
