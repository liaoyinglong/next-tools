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
  /** Models reachable from more than one generated API file (and their dependencies). */
  sharedRefs: Set<string>;
  /** API output identity -> all reachable original references (Req + Res). */
  ownerRefs: Map<string, Set<string>>;
  /** Stable local names, reserving Req and Res for the operation itself. */
  localNames: Map<string, string>;
  /** Synthetic shared shapes and original model aliases. */
  syntheticSchemas: Map<string, unknown>;
  aliases: Map<string, string>;
  /** Root model documentation retained at use sites when its alias is elided. */
  aliasDescriptions: Map<string, string>;
  rootShapes: WeakMap<object, string>;
  claimName: (name: string) => string;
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
    for (const key of Object.keys(schemas).sort()) {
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
    sharedRefs: new Set(),
    ownerRefs: new Map(),
    localNames: new Map(),
    syntheticSchemas: new Map(),
    aliases: new Map(),
    aliasDescriptions: new Map(),
    rootShapes: new WeakMap(),
    claimName,
  };
}

export interface OperationSchemaRoots {
  owner: string;
  roots: { schema: unknown; label: 'Req' | 'Res'; allowShape?: boolean }[];
}

function rawSchema(
  parsed: ParsedDocument,
  registry: SharedTypesRegistry,
  ref: string,
) {
  return registry.syntheticSchemas.get(ref) ?? resolveJsonPointer(parsed, ref);
}

/** Collect only actual reference edges, stopping cycles by ref in the caller. */
function collectRefs(value: unknown, visit: (ref: string) => void) {
  const seen = new WeakSet<object>();
  function walk(node: unknown) {
    if (!node || typeof node !== 'object' || seen.has(node)) return;
    seen.add(node);
    for (const [key, child] of Object.entries(node)) {
      if (key === '$ref' && typeof child === 'string') {
        visit(child);
      } else {
        walk(child);
      }
    }
  }
  walk(value);
}

/**
 * Conservative structural identity: only nonempty object models; sort object
 * keys and the required set. Ignore the *root* description only. All nested
 * documentation, constraints, references, extensions, and enum values remain
 * part of the identity. Do not treat merely TS-assignable types as equal.
 */
function shapeKey(schema: unknown): string | undefined {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return;
  const model = schema as Record<string, unknown>;
  if (
    '$ref' in model ||
    (model.type !== undefined && model.type !== 'object') ||
    !model.properties ||
    typeof model.properties !== 'object' ||
    Array.isArray(model.properties) ||
    !Object.keys(model.properties).length
  )
    return;
  const active = new WeakSet<object>();
  function canonical(node: unknown, root = false): unknown {
    if (!node || typeof node !== 'object') return node;
    if (active.has(node)) throw new Error('Cyclic schema object');
    active.add(node);
    try {
      if (Array.isArray(node)) return node.map((item) => canonical(item));
      return Object.fromEntries(
        Object.entries(node)
          .filter(([key]) => !root || key !== 'description')
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([key, value]) => [
            key,
            key === 'required' &&
            Array.isArray(value) &&
            value.every((item) => typeof item === 'string')
              ? [...value].sort()
              : canonical(value),
          ]),
      );
    } finally {
      active.delete(node);
    }
  }
  try {
    return JSON.stringify(canonical(model, true));
  } catch {
    return undefined;
  }
}

/** Plan once, from the exact effective request/response schemas, before emitting files. */
export function planSharedTypes(
  parsed: ParsedDocument,
  registry: SharedTypesRegistry,
  operations: OperationSchemaRoots[],
): void {
  const owners = new Map<string, Set<string>>();
  const edges = new Map<string, Set<string>>();
  const getEdges = (ref: string) => {
    let result = edges.get(ref);
    if (!result) {
      result = new Set();
      collectRefs(rawSchema(parsed, registry, ref), (nested) =>
        result!.add(nested),
      );
      edges.set(ref, result);
    }
    return result;
  };
  const ensureRef = (ref: string) => {
    if (registry.refToTypeName.has(ref)) return true;
    if (!ref.startsWith('#/') || resolveJsonPointer(parsed, ref) === undefined)
      return false;
    registry.refToTypeName.set(
      ref,
      registry.claimName(ref.split('/').slice(1).join(' ')),
    );
    return true;
  };
  const sorted = [...operations].sort((a, b) =>
    a.owner < b.owner ? -1 : a.owner > b.owner ? 1 : 0,
  );
  for (const operation of sorted) {
    const refs = new Set<string>();
    const queue: string[] = [];
    registry.ownerRefs.set(operation.owner, refs);
    for (const root of operation.roots) {
      collectRefs(root.schema, (ref) => queue.push(ref));
    }
    for (let i = 0; i < queue.length; i++) {
      const ref = queue[i]!;
      if (refs.has(ref) || !ensureRef(ref)) continue;
      refs.add(ref);
      let set = owners.get(ref);
      if (!set) owners.set(ref, (set = new Set()));
      set.add(operation.owner);
      queue.push(...getEdges(ref));
    }
  }
  for (const [ref, uses] of owners) {
    if (uses.size > 1) registry.sharedRefs.add(ref);
  }

  // Compare named referenced models and effective inline Req/Res objects.
  // Do not hoist empty/primitive schemas or erase different field descriptions.
  const groups = new Map<
    string,
    {
      named: string[];
      inline: { owner: string; label: string; schema: object }[];
    }
  >();
  const groupFor = (schema: unknown) => {
    const key = shapeKey(schema);
    if (!key) return undefined;
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { named: [], inline: [] }));
    return group;
  };
  for (const ref of [...owners.keys()].sort()) {
    groupFor(rawSchema(parsed, registry, ref))?.named.push(ref);
  }
  for (const operation of sorted) {
    for (const root of operation.roots) {
      if (root.allowShape === false) continue;
      groupFor(root.schema)?.inline.push({
        owner: operation.owner,
        label: root.label,
        schema: root.schema as object,
      });
    }
  }
  let nextShape = 0;
  for (const group of groups.values()) {
    if (group.named.length + group.inline.length < 2) continue;
    const groupOwners = new Set(group.inline.map((root) => root.owner));
    for (const ref of group.named)
      owners.get(ref)?.forEach((owner) => groupOwners.add(owner));
    if (groupOwners.size < 2) continue;
    const firstRef = group.named[0];
    const firstInline = group.inline[0];
    const schema = cloneSchemaDeep(
      firstRef ? rawSchema(parsed, registry, firstRef) : firstInline!.schema,
    ) as Record<string, unknown>;
    delete schema.description;
    const name = registry.claimName(
      firstRef
        ? registry.refToTypeName.get(firstRef)! + 'Shape'
        : firstInline!.owner + ' ' + firstInline!.label + ' Shape',
    );
    // Internal synthetic references never modify the original Swagger or snapshots.
    const ref = 'dune:shared-shape:' + nextShape++;
    registry.refToTypeName.set(ref, name);
    registry.syntheticSchemas.set(ref, schema);
    registry.sharedRefs.add(ref);
    for (const named of group.named) {
      registry.aliases.set(named, ref);
      const original = rawSchema(parsed, registry, named) as {
        description?: unknown;
      };
      if (typeof original.description === 'string') {
        registry.aliasDescriptions.set(named, original.description);
      }
    }
    for (const inline of group.inline)
      registry.rootShapes.set(inline.schema, ref);
  }

  // shared.ts must never depend on local API modules, including cycles.
  const queue = [...registry.sharedRefs];
  for (let i = 0; i < queue.length; i++) {
    for (const ref of getEdges(queue[i]!)) {
      const targetRef = registry.aliases.get(ref) ?? ref;
      if (ensureRef(targetRef) && !registry.sharedRefs.has(targetRef)) {
        registry.sharedRefs.add(targetRef);
        queue.push(targetRef);
      }
    }
  }

  const used = new Set(registry.refToTypeName.values());
  used.add('Req');
  used.add('Res');
  for (const [ref, name] of registry.refToTypeName) {
    if (registry.sharedRefs.has(ref) || registry.aliases.has(ref)) continue;
    let localName = name;
    if (name === 'Req' || name === 'Res') {
      let suffix = 1;
      localName = name + 'Model';
      while (used.has(localName)) localName = name + 'Model' + ++suffix;
      used.add(localName);
    }
    registry.localNames.set(ref, localName);
  }
}

export interface ReplaceSharedRefsResult<T> {
  schema: T;
  /** Temporary literal -> fully qualified or local TS type expression. */
  sentinelToTypeName: Map<string, string>;
  importedTypes: string[];
}

/** A reference redirected directly to a shared Shape has no separate named
 * declaration on which to retain its description. Carry that description
 * onto the use site, but never replace an explicit use-site description.
 */
function retainElidedAliasDescription(
  registry: SharedTypesRegistry,
  ref: string,
  rest: Record<string, unknown>,
): Record<string, unknown> {
  if (
    registry.sharedRefs.has(ref) ||
    !registry.aliases.has(ref) ||
    typeof rest.description === 'string'
  ) {
    return rest;
  }
  const description = registry.aliasDescriptions.get(ref);
  return description === undefined ? rest : { ...rest, description };
}

function makeSentinelReplacer(registry: SharedTypesRegistry) {
  const sentinelToTypeName = new Map<string, string>();
  const expressions = new Map<string, string>();
  const imported = new Set<string>();
  function replacement(ref: string) {
    const targetRef =
      registry.aliases.has(ref) && !registry.sharedRefs.has(ref)
        ? registry.aliases.get(ref)!
        : ref;
    const name = registry.refToTypeName.get(targetRef);
    if (!name) return undefined;
    const shared = registry.sharedRefs.has(targetRef);
    const expression = shared
      ? `${SHARED_TYPES_NAMESPACE}.${name}`
      : (registry.localNames.get(targetRef) ?? name);
    if (shared) imported.add(name);
    let sentinel = expressions.get(expression);
    if (!sentinel) {
      sentinel = `${SHARED_REF_SENTINEL_PREFIX}${expressions.size}__`;
      expressions.set(expression, sentinel);
      sentinelToTypeName.set(sentinel, expression);
    }
    return { type: 'string', enum: [sentinel] };
  }
  return { replacement, sentinelToTypeName, imported };
}

/** Replace refs with temporary literals before invoking the JSON Schema compiler.
 * Local types are emitted once per operation, shared types once per output group.
 */
export function replaceSharedRefsWithSentinels<T>(
  inputSchema: T,
  registry: SharedTypesRegistry,
): ReplaceSharedRefsResult<T> {
  const { replacement, sentinelToTypeName, imported } =
    makeSentinelReplacer(registry);
  const transform = (node: unknown, root = false): unknown => {
    if (!node || typeof node !== 'object') return node;
    if (Array.isArray(node)) return node.map((item) => transform(item));
    const record = node as Record<string, unknown>;
    const inlineRef = root ? registry.rootShapes.get(node) : undefined;
    const ref = inlineRef ?? record.$ref;
    if (typeof ref === 'string') {
      const replaced = replacement(ref);
      if (replaced) {
        const rest = inlineRef
          ? typeof record.description === 'string'
            ? { description: record.description }
            : {}
          : Object.fromEntries(
              Object.entries(record)
                .filter(([key]) => key !== '$ref')
                .map(([key, value]) => [key, transform(value)]),
            );
        return {
          ...retainElidedAliasDescription(registry, ref, rest),
          ...replaced,
        };
      }
    }
    return Object.fromEntries(
      Object.entries(record).map(([key, value]) => [key, transform(value)]),
    );
  };
  return {
    schema: transform(inputSchema, true) as T,
    sentinelToTypeName,
    importedTypes: [...imported].sort(),
  };
}

export function restoreSharedRefSentinels(
  code: string,
  sentinelToTypeName: Map<string, string>,
): string {
  let result = code;
  for (const [sentinel, typeName] of sentinelToTypeName) {
    result = result.replace(new RegExp(`['"]${sentinel}['"]`, 'g'), typeName);
  }
  return result;
}

function generateDefinitions(
  parsed: ParsedDocument,
  registry: SharedTypesRegistry,
  refs: Iterable<string>,
  apiConfig: ApiConfig,
  local: boolean,
): { code: string; importedTypes: string[] } {
  const { replacement, sentinelToTypeName, imported } =
    makeSentinelReplacer(registry);
  const defs: Record<string, unknown> = {};
  const nameOf = (ref: string) =>
    local
      ? (registry.localNames.get(ref) ?? registry.refToTypeName.get(ref))
      : registry.refToTypeName.get(ref);

  const rewrite = (node: unknown): unknown => {
    if (!node || typeof node !== 'object') return node;
    if (Array.isArray(node)) return node.map(rewrite);
    const record = node as Record<string, unknown>;
    const ref = record.$ref;
    if (typeof ref === 'string') {
      const targetRef =
        registry.aliases.has(ref) && !registry.sharedRefs.has(ref)
          ? registry.aliases.get(ref)!
          : ref;
      if (nameOf(targetRef)) {
        const rest = Object.fromEntries(
          Object.entries(record)
            .filter(([key]) => key !== '$ref')
            .map(([key, value]) => [key, rewrite(value)]),
        );
        const documented = retainElidedAliasDescription(registry, ref, rest);
        if (local && registry.sharedRefs.has(targetRef))
          return { ...documented, ...replacement(targetRef) };
        return { ...documented, $ref: '#/$defs/' + nameOf(targetRef) };
      }
    }
    return Object.fromEntries(
      Object.entries(record).map(([key, value]) => [key, rewrite(value)]),
    );
  };

  for (const ref of refs) {
    const name = nameOf(ref);
    if (!name) continue;
    const original = rawSchema(parsed, registry, ref);
    if (original === undefined) continue;
    const alias = registry.aliases.get(ref);
    if (alias && !local) {
      const description = (original as { description?: unknown }).description;
      defs[name] = {
        $ref: '#/$defs/' + nameOf(alias),
        ...(typeof description === 'string' ? { description } : {}),
      };
    } else {
      defs[name] = rewrite(cloneSchemaDeep(original));
    }
  }
  const sortedDefs = Object.fromEntries(
    Object.entries(defs).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
  if (!Object.keys(sortedDefs).length) return { code: '', importedTypes: [] };
  normalizeSchemaForGenerationDeep(sortedDefs);
  if (isTargetOptionEnabled(apiConfig.compatibleNumberString, 'req'))
    widenNumberToStringDeep(sortedDefs);
  if (isTargetOptionEnabled(apiConfig.uppercaseEnums, 'req'))
    uppercaseEnumsDeep(sortedDefs);
  const rawCode = generate({ type: 'object', $defs: sortedDefs } as never, {
    name: SHARED_ROOT_NAME,
  });
  const rootDeclPattern = new RegExp(
    String.raw`export\s+(?:type|interface)\s+${SHARED_ROOT_NAME}\b[^;]*;?\s*`,
  );
  return {
    code: restoreSharedRefSentinels(
      rawCode.replace(rootDeclPattern, '').trim(),
      sentinelToTypeName,
    ),
    importedTypes: [...imported].sort(),
  };
}

export function generateLocalTypesCode(
  parsed: ParsedDocument,
  registry: SharedTypesRegistry,
  owner: string,
  apiConfig: ApiConfig,
) {
  const refs = [...(registry.ownerRefs.get(owner) ?? [])].filter(
    (ref) => !registry.sharedRefs.has(ref) && !registry.aliases.has(ref),
  );
  return generateDefinitions(parsed, registry, refs, apiConfig, true);
}

export function generateSharedTypesCode(
  parsed: ParsedDocument,
  registry: SharedTypesRegistry,
  apiConfig: ApiConfig,
): string | undefined {
  const { code } = generateDefinitions(
    parsed,
    registry,
    registry.sharedRefs,
    apiConfig,
    false,
  );
  return code
    ? `// do not edit this file manually, it will be overwritten by @dune2/cli\n\n${code}\n`
    : undefined;
}
