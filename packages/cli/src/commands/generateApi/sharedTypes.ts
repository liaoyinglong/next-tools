import { generate } from '@fumari/json-schema-ts';
import type { OpenAPIV2, OpenAPIV3 } from 'openapi-types';
import type { ApiConfig } from '../../shared/config';
import type { ParsedDocument } from './context';
import {
  cloneSchemaDeep,
  isTargetOptionEnabled,
  normalizeSchemaForGenerationDeep,
  resolveJsonPointer,
  uppercaseEnumsDeep,
  widenNumberToStringDeep,
} from './schema';

const SHARED_REF_SENTINEL_PREFIX = '__DUNE_SHARED_REF_';
const SHARED_ROOT_NAME = '__DUNE_SHARED_ROOT__';

const TYPE_AFFECTING_OPTIONS = [
  'uppercaseEnums',
  'compatibleNumberString',
] as const;

export const SHARED_TYPES_FILE_NAME = 'shared.ts';
export const SHARED_TYPES_NAMESPACE = '__DuneSharedTypes';

function encodePointerSegment(segment: string): string {
  return segment.replace(/~/g, '~0').replace(/\//g, '~1');
}

function toPascalCase(input: string): string {
  const words = input.match(/[A-Za-z0-9]+/g);
  if (!words) return 'Type';
  let name = words
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join('');
  if (/^[0-9]/.test(name)) {
    name = `_${name}`;
  }
  return name;
}

/**
 * 校验开启 `extractSharedTypes` 时的配置兼容性。
 * 影响 TS 类型定义的配置项（`uppercaseEnums`、`compatibleNumberString`）
 * 必须对 `req` 与 `res` 保持一致，否则共享类型无法同时满足两边语义。
 */
export function validateSharedTypesConfig(apiConfig: ApiConfig): void {
  if (!apiConfig.extractSharedTypes || apiConfig.enableTs === false) {
    return;
  }

  const mismatched: string[] = [];
  for (const key of TYPE_AFFECTING_OPTIONS) {
    const option = apiConfig[key];
    if (option && typeof option === 'object') {
      const reqEnabled = Boolean(option.req);
      const resEnabled = Boolean(option.res);
      if (reqEnabled !== resEnabled) {
        mismatched.push(`${key} (req: ${reqEnabled}, res: ${resEnabled})`);
      }
    }
  }

  if (mismatched.length > 0) {
    throw new Error(
      `extractSharedTypes 与以下不一致的 req/res 配置不兼容：${mismatched.join('、')}。` +
        `请将这些配置改为 boolean 或让 req 与 res 保持一致，或者关闭 extractSharedTypes。`,
    );
  }
}

export interface SharedTypesRegistry {
  /** OpenAPI `$ref` 路径 -> 共享类型名（如 `#/components/schemas/User` -> `User`） */
  refToTypeName: Map<string, string>;
  /** 各接口实际直接引用到的 `$ref` 集合 */
  usedRefs: Set<string>;
}

/**
 * 收集文档中 `components.schemas`（OpenAPI 3）与 `definitions`（Swagger 2）的所有 schema 定义，
 * 为每个 `$ref` 分配唯一且稳定的 PascalCase 类型名。
 */
export function createSharedTypesRegistry(
  parsed: ParsedDocument,
): SharedTypesRegistry {
  const refToTypeName = new Map<string, string>();
  const usedNames = new Set<string>();

  const claimName = (rawName: string): string => {
    const base = toPascalCase(rawName);
    let candidate = base;
    let suffix = 2;
    while (usedNames.has(candidate)) {
      candidate = `${base}${suffix++}`;
    }
    usedNames.add(candidate);
    return candidate;
  };

  const registerSchemas = (
    prefix: string,
    schemas: Record<string, unknown> | undefined,
  ) => {
    if (!schemas || typeof schemas !== 'object') {
      return;
    }
    for (const key of Object.keys(schemas)) {
      const ref = `${prefix}/${encodePointerSegment(key)}`;
      refToTypeName.set(ref, claimName(key));
    }
  };

  const v3Schemas = (parsed as OpenAPIV3.Document).components?.schemas;
  registerSchemas('#/components/schemas', v3Schemas);

  const v2Defs = (parsed as OpenAPIV2.Document).definitions;
  registerSchemas('#/definitions', v2Defs);

  // A local JSON Pointer may target a subschema rather than a whole model.
  // Register those references too, so both API modules and the shared graph
  // can resolve them without retaining the entire source document.
  const nestedRefs = new Set<string>();
  const seen = new WeakSet<object>();
  const collect = (node: unknown) => {
    if (!node || typeof node !== 'object' || seen.has(node)) return;
    seen.add(node);
    for (const [key, value] of Object.entries(node)) {
      if (
        key === '$ref' &&
        typeof value === 'string' &&
        value.startsWith('#/') &&
        !refToTypeName.has(value) &&
        resolveJsonPointer(parsed, value) !== undefined
      ) {
        nestedRefs.add(value);
      } else {
        collect(value);
      }
    }
  };
  collect(parsed);
  for (const ref of [...nestedRefs].sort()) {
    refToTypeName.set(
      ref,
      claimName(
        ref
          .split('/')
          .slice(
            ref.startsWith('#/definitions/')
              ? 2
              : ref.startsWith('#/components/schemas/')
                ? 3
                : 1,
          )
          .join(' '),
      ),
    );
  }

  return {
    refToTypeName,
    usedRefs: new Set<string>(),
  };
}

export interface ReplaceSharedRefsResult<T> {
  schema: T;
  sentinelToTypeName: Map<string, string>;
  importedTypes: string[];
}

/**
 * 将 schema 中命中共享注册表的 `$ref` 替换为唯一字符串枚举哨兵，
 * 避免 `@fumari/json-schema-ts` 在单个接口文件内重复内联声明。
 */
export function replaceSharedRefsWithSentinels<T>(
  inputSchema: T,
  registry: SharedTypesRegistry,
): ReplaceSharedRefsResult<T> {
  const sentinelToTypeName = new Map<string, string>();
  const typeNameToSentinel = new Map<string, string>();
  const importedTypeSet = new Set<string>();
  let nextIndex = 0;

  const getSentinel = (ref: string, typeName: string): string => {
    registry.usedRefs.add(ref);
    importedTypeSet.add(typeName);
    const existing = typeNameToSentinel.get(typeName);
    if (existing) {
      return existing;
    }
    const sentinel = `${SHARED_REF_SENTINEL_PREFIX}${nextIndex++}__`;
    typeNameToSentinel.set(typeName, sentinel);
    sentinelToTypeName.set(sentinel, typeName);
    return sentinel;
  };

  const transform = (node: unknown, isRoot: boolean): unknown => {
    if (!node || typeof node !== 'object') {
      return node;
    }
    if (Array.isArray(node)) {
      return node.map((item) => transform(item, false));
    }

    const record = node as Record<string, unknown>;
    if (typeof record.$ref === 'string') {
      const typeName = registry.refToTypeName.get(record.$ref);
      if (typeName) {
        const sentinel = getSentinel(record.$ref, typeName);
        const rest: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(record)) {
          if (key === '$ref') continue;
          if (isRoot && (key === 'components' || key === 'definitions')) {
            continue;
          }
          rest[key] = transform(value, false);
        }
        return {
          ...rest,
          type: 'string',
          enum: [sentinel],
        };
      }
    }

    const next: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(record)) {
      // buildRefContext 挂载在根对象上的 components/definitions 仅供 $ref 解析，
      // 不属于当前接口直接引用的类型，跳过以免误记录为当前文件的 import。
      if (isRoot && (key === 'components' || key === 'definitions')) {
        continue;
      }
      next[key] = transform(value, false);
    }
    return next;
  };

  return {
    schema: transform(inputSchema, true) as T,
    sentinelToTypeName,
    importedTypes: Array.from(importedTypeSet).sort(),
  };
}

export function restoreSharedRefSentinels(
  code: string,
  sentinelToTypeName: Map<string, string>,
): string {
  let result = code;
  for (const [sentinel, typeName] of sentinelToTypeName.entries()) {
    result = result.replace(
      new RegExp(`['"]${sentinel}['"]`, 'g'),
      `${SHARED_TYPES_NAMESPACE}.${typeName}`,
    );
  }
  return result;
}

function rewriteRefsToDefs(
  node: unknown,
  refToTypeName: Map<string, string>,
  onRef: (ref: string) => void,
): unknown {
  if (!node || typeof node !== 'object') {
    return node;
  }
  if (Array.isArray(node)) {
    return node.map((item) => rewriteRefsToDefs(item, refToTypeName, onRef));
  }

  const record = node as Record<string, unknown>;
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (key === '$ref' && typeof value === 'string') {
      const typeName = refToTypeName.get(value);
      if (typeName) {
        onRef(value);
        next.$ref = `#/$defs/${typeName}`;
        continue;
      }
    }
    next[key] = rewriteRefsToDefs(value, refToTypeName, onRef);
  }
  return next;
}

/**
 * 基于已使用的 `$ref` 集合计算传递闭包，生成共享类型文件（`shared.ts`）内容。
 */
export function generateSharedTypesCode(
  parsed: ParsedDocument,
  registry: SharedTypesRegistry,
  apiConfig: ApiConfig,
): string | undefined {
  if (registry.usedRefs.size === 0) {
    return undefined;
  }

  const visitedRefs = new Set<string>();
  const queue = Array.from(registry.usedRefs);
  const defs: Record<string, unknown> = {};

  while (queue.length > 0) {
    const ref = queue.shift()!;
    if (visitedRefs.has(ref)) continue;
    visitedRefs.add(ref);

    const typeName = registry.refToTypeName.get(ref);
    if (!typeName) continue;

    const rawSchema = resolveJsonPointer(parsed, ref);
    if (rawSchema === undefined) continue;

    const cloned = cloneSchemaDeep(rawSchema);
    const rewritten = rewriteRefsToDefs(
      cloned,
      registry.refToTypeName,
      (nestedRef) => {
        if (!visitedRefs.has(nestedRef)) {
          queue.push(nestedRef);
        }
      },
    );
    defs[typeName] = rewritten;
  }

  const sortedDefs: Record<string, unknown> = {};
  for (const name of Object.keys(defs).sort()) {
    sortedDefs[name] = defs[name];
  }

  if (Object.keys(sortedDefs).length === 0) {
    return undefined;
  }

  normalizeSchemaForGenerationDeep(sortedDefs);
  if (isTargetOptionEnabled(apiConfig.compatibleNumberString, 'req')) {
    widenNumberToStringDeep(sortedDefs);
  }
  if (isTargetOptionEnabled(apiConfig.uppercaseEnums, 'req')) {
    uppercaseEnumsDeep(sortedDefs);
  }

  const rawCode = generate(
    {
      type: 'object',
      $defs: sortedDefs,
    } as never,
    {
      name: SHARED_ROOT_NAME,
    },
  );

  const rootDeclPattern = new RegExp(
    `export\\s+(?:type|interface)\\s+${SHARED_ROOT_NAME}\\b[^;]*;?\\s*`,
  );
  const body = rawCode.replace(rootDeclPattern, '').trim();
  if (!body) {
    return undefined;
  }

  return `// do not edit this file manually, it will be overwritten by @dune2/cli\n\n${body}\n`;
}
