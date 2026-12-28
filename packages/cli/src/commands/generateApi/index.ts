import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'path';
import type { OpenAPIV3 } from 'openapi-types';
import pMap from 'p-map';
import { createLogger } from '../../shared';
import { ApiConfig, getConfig } from '../../shared/config';
import { promptApiConfigEnable } from '../../shared/promptConfigEnable';
import { asyncLocalStorage, type SwaggerParseState } from './context';
import { runCodeFormatter } from './formatter';
import {
  prepareOwnership,
  writeManifest,
  restorePreserved,
  matchesOutput,
} from './ownership';
import { parseSwagger } from './parseSwagger';
import {
  generateApiRequestCode,
  prepareOperationSchemas,
  type PreparedOperationSchemas,
} from './requestCode';
import {
  createSharedTypesRegistry,
  generateSharedTypesCode,
  planSharedTypes,
  SHARED_TYPES_FILE_NAME,
  validateSharedTypesConfig,
} from './sharedTypes';

const log = createLogger('generateApi');

const HTTP_METHODS = [
  'get',
  'put',
  'post',
  'delete',
  'patch',
  'head',
  'options',
] as const;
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
  let sanitized = segment.replace(/[<>:"\\|?*\u0000-\u001F]/g, '_');
  sanitized = sanitized.replace(/[. ]+$/, '_');
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(sanitized))
    sanitized = '_' + sanitized;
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

  const claimed = new Map<string, string>();
  const dirs = new Set<string>();
  for (const [url, item] of pathEntries) {
    if (item?.trace) throw new Error(`Unsupported HTTP method TRACE: ${url}`);
    for (const method of HTTP_METHODS) {
      if (!item?.[method]) continue;
      const file = resolveOperationOutputPath({
        outputDir: apiConfig.output!,
        url,
        method,
        enableTs: apiConfig.enableTs,
      });
      const key = file.toLowerCase();
      if (claimed.has(key) || dirs.has(key))
        throw new Error(`Output collision: ${method.toUpperCase()} ${url}`);
      for (
        let dir = path.dirname(key);
        dir !== path.dirname(dir);
        dir = path.dirname(dir)
      ) {
        if (claimed.has(dir))
          throw new Error(
            `Output collision: ${claimed.get(dir)} and ${method.toUpperCase()} ${url}`,
          );
        dirs.add(dir);
      }
      claimed.set(key, method.toUpperCase() + ' ' + url);
    }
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

  // Plan sharing from the exact schemas that will be emitted. In particular,
  // ignored responses, flattened parameters and custom response transformers
  // must not inflate reference counts. The transformer runs only once.
  const prepared = new Map<string, PreparedOperationSchemas>();
  const preparationErrors = new Map<string, unknown>();
  if (sharedTypesRegistry) {
    asyncLocalStorage.run(runState, () => {
      for (const [url, item] of pathEntries) {
        for (const method of HTTP_METHODS) {
          const operation = item?.[method];
          if (!operation) continue;
          const owner = method + ' ' + url;
          try {
            prepared.set(
              owner,
              prepareOperationSchemas(operation, item.parameters, apiConfig),
            );
          } catch (error) {
            preparationErrors.set(owner, error);
          }
        }
      }
      planSharedTypes(
        state.parsed,
        sharedTypesRegistry,
        [...prepared].map(([owner, value]) => ({
          owner,
          roots: [
            {
              label: 'Req',
              schema: value.req.schemaObject,
              allowShape: !value.req.hasNonJsonBodySentinel,
            },
            { label: 'Res', schema: value.res.schemaObject },
          ],
        })),
      );
    });
  }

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
              const owner = method + ' ' + url;
              if (preparationErrors.has(owner))
                throw preparationErrors.get(owner);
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
                owner,
                prepared: prepared.get(owner),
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
 * formatting and snapshot persistence have succeeded. The formatter runs in
 * the sibling staging directory so a failed formatter cannot affect old output.
 */
async function generateOutput(
  apiConfig: ApiConfig,
  state: SwaggerParseState,
  options: GenerateApiOptions,
  cwd: string,
) {
  const output = apiConfig.output!;
  const parent = path.dirname(output);
  // Refuse symlinked output ancestors (including the destination itself).
  for (
    let current = output;
    current !== path.resolve(cwd) && current !== path.dirname(current);
    current = path.dirname(current)
  ) {
    const stat = await fs.lstat(current).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (stat?.isSymbolicLink())
      throw new Error(`Output path contains a symlink: ${current}`);
  }
  const preview = options.dryRun || options.check;
  if (!preview) await fs.mkdir(parent, { recursive: true });
  const stagingParent = preview
    ? await fs.stat(parent).then(
        () => parent,
        () => os.tmpdir(),
      )
    : parent;
  const workDir = await fs.mkdtemp(path.join(stagingParent, '.dune-codegen-'));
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

    // Snapshots are written only after formatting. Reserve their names up front
    // for ownership/conflict checks, then write the actual contents later.
    const snapshots = [
      ['swagger.json', state.remoteSwaggerSnapshot],
      ['swagger.bundle.json', state.remoteBundleSnapshot],
    ] as const;
    for (const [name, content] of snapshots) {
      if (content !== undefined)
        await fs.writeFile(path.join(staged, name), content, { flag: 'wx' });
    }
    const ownership = await prepareOwnership(
      output,
      staged,
      localInputs,
      state.remoteSwaggerSnapshot !== undefined,
    );
    for (const [name, content] of snapshots) {
      if (content !== undefined) await fs.unlink(path.join(staged, name));
    }
    if (!(await runCodeFormatter({ ...apiConfig, output: staged })))
      throw new Error('格式化失败');
    for (const [name, content] of snapshots) {
      if (content !== undefined)
        await fs.writeFile(path.join(staged, name), content, { flag: 'wx' });
    }
    await writeManifest(staged, ownership.next);

    if (preview) {
      const unchanged = await matchesOutput(
        output,
        staged,
        ownership.old,
        ownership.preserved,
      );
      log.info(
        '%s: %s',
        output,
        unchanged ? 'up to date' : 'generated output differs',
      );
      if (options.check && !unchanged)
        throw new Error('Generated output is out of date');
      return result;
    }

    // Complete the directory before publishing, including .gitignore and local inputs.
    await restorePreserved(output, staged, ownership.preserved);
    try {
      await fs.rename(output, previous);
      previousMoved = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    await fs.rename(staged, output);
    published = true;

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

export interface GenerateApiOptions {
  all?: boolean;
  config?: string;
  only?: string;
  dryRun?: boolean;
  check?: boolean;
}

export async function generateApi(options: GenerateApiOptions = {}) {
  const config = await getConfig(options.config);
  const enabled = (config.api ?? []).filter((item) => item.enabled !== false);
  if (options.all && options.only)
    throw new Error('--all and --only cannot be combined');
  const selectedConfigs = options.only
    ? enabled.filter((item) => item.output === options.only)
    : options.all || options.dryRun || options.check || enabled.length <= 1
      ? enabled
      : await promptApiConfigEnable(enabled);
  if (options.only && selectedConfigs.length !== 1)
    throw new Error(
      'No unique enabled API config matches --only ' + options.only,
    );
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
    return { failed: skippedConfigCount };
  }

  log.info('本次将生成 %d 个 API 配置', apiConfigs.length);

  let totalSuccessCount = 0;
  let totalFailedCount = skippedConfigCount;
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
    return { failed: totalFailedCount };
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
      const result = await generateOutput(apiConfig, state, options, cwd);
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
  return { failed: totalFailedCount };
}
