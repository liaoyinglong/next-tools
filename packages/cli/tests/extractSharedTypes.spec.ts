import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  generatePaths,
  resolveSharedTypesImportPath,
} from '../src/commands/generateApi';
import { parseSwagger } from '../src/commands/generateApi/parseSwagger';
import { validateSharedTypesConfig } from '../src/commands/generateApi/sharedTypes';
import { apiConfigNormalizer } from '../src/shared/config/normalizeConfig';

const makeState = (parsed: unknown) =>
  ({ parsed, parser: { $refs: new Map() } }) as never;

const makeSharedDoc = () =>
  ({
    openapi: '3.0.0',
    info: { title: 'shared-test', version: '1.0.0' },
    components: {
      schemas: {
        Address: {
          type: 'object',
          required: ['city'],
          properties: {
            city: { type: 'string', description: '城市' },
          },
        },
        User: {
          type: 'object',
          required: ['id', 'status'],
          properties: {
            id: { type: 'integer' },
            name: { type: 'string' },
            status: { type: 'string', enum: ['active', 'inactive'] },
            address: { $ref: '#/components/schemas/Address' },
          },
        },
        UnusedModel: {
          type: 'object',
          properties: {
            secret: { type: 'string' },
          },
        },
      },
    },
    paths: {
      '/users': {
        get: {
          summary: '用户列表',
          operationId: 'listUsers',
          responses: {
            200: {
              description: 'ok',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      data: {
                        type: 'array',
                        items: { $ref: '#/components/schemas/User' },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      '/users/{id}': {
        get: {
          summary: '用户详情',
          operationId: 'getUserById',
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'integer' },
            },
          ],
          responses: {
            200: {
              description: 'ok',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      data: { $ref: '#/components/schemas/User' },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  }) as never;

let tmpDir: string;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dune-shared-types-'));
});

afterEach(async () => {
  await fs.rm(tmpDir, { recursive: true, force: true });
});

describe('validateSharedTypesConfig', () => {
  it('throws when uppercaseEnums differs between req and res', () => {
    const config = apiConfigNormalizer({
      swaggerJSONPath: 'x.json',
      extractSharedTypes: true,
      uppercaseEnums: { req: true, res: false },
    });

    expect(() => validateSharedTypesConfig(config)).toThrow(
      /uppercaseEnums \(req: true, res: false\)/,
    );
  });

  it('throws when compatibleNumberString differs between req and res', () => {
    const config = apiConfigNormalizer({
      swaggerJSONPath: 'x.json',
      extractSharedTypes: true,
      compatibleNumberString: { req: false, res: true },
    });

    expect(() => validateSharedTypesConfig(config)).toThrow(
      /compatibleNumberString \(req: false, res: true\)/,
    );
  });

  it('allows consistent req/res options and differing enableEnums', () => {
    const config = apiConfigNormalizer({
      swaggerJSONPath: 'x.json',
      extractSharedTypes: true,
      uppercaseEnums: { req: true, res: true },
      compatibleNumberString: true,
      enableEnums: { req: false, res: true },
    });

    expect(() => validateSharedTypesConfig(config)).not.toThrow();
  });

  it('skips validation when extractSharedTypes is false or enableTs is false', () => {
    expect(() =>
      validateSharedTypesConfig(
        apiConfigNormalizer({
          swaggerJSONPath: 'x.json',
          extractSharedTypes: false,
          uppercaseEnums: { req: true, res: false },
        }),
      ),
    ).not.toThrow();

    expect(() =>
      validateSharedTypesConfig(
        apiConfigNormalizer({
          swaggerJSONPath: 'x.json',
          extractSharedTypes: true,
          enableTs: false,
          uppercaseEnums: { req: true, res: false },
        }),
      ),
    ).not.toThrow();
  });
});

describe('resolveSharedTypesImportPath', () => {
  it('computes posix relative import paths without .ts extension', () => {
    const output = path.resolve(tmpDir, 'apis');
    expect(
      resolveSharedTypesImportPath(output, path.join(output, 'get.ts')),
    ).toBe('./shared');
    expect(
      resolveSharedTypesImportPath(
        output,
        path.join(output, 'users', 'get.ts'),
      ),
    ).toBe('../shared');
    expect(
      resolveSharedTypesImportPath(
        output,
        path.join(output, 'users', '{id}', 'get.ts'),
      ),
    ).toBe('../../shared');
  });
});

describe('generatePaths with extractSharedTypes', () => {
  it('extracts referenced $ref schemas and transitive deps into shared.ts', async () => {
    const output = path.join(tmpDir, 'apis');
    const result = await generatePaths(
      apiConfigNormalizer({
        swaggerJSONPath: 'x.json',
        output,
        extractSharedTypes: true,
        enableEnums: { req: false, res: true },
      }),
      makeState(makeSharedDoc()),
    );

    expect(result).toEqual({
      hasPaths: true,
      generatedCount: 2,
      skippedCount: 0,
    });

    const sharedCode = await fs.readFile(
      path.join(output, 'shared.ts'),
      'utf8',
    );
    expect(sharedCode).toContain('export interface User');
    expect(sharedCode).toContain('export interface Address');
    expect(sharedCode).not.toContain('UnusedModel');
    expect(sharedCode).not.toContain('__DUNE_SHARED_ROOT__');

    const listCode = await fs.readFile(
      path.join(output, 'users', 'get.ts'),
      'utf8',
    );
    expect(listCode).toContain(
      "import type * as __DuneSharedTypes from '../shared';",
    );
    expect(listCode).toContain('export type Res = __DuneSharedTypes.User[];');
    expect(listCode).not.toContain('export interface User');
    // enableEnums 仍基于原始 $ref 解析枚举值
    expect(listCode).toContain('status: ["active", "inactive"]');

    const detailCode = await fs.readFile(
      path.join(output, 'users', '{id}', 'get.ts'),
      'utf8',
    );
    expect(detailCode).toContain(
      "import type * as __DuneSharedTypes from '../../shared';",
    );
    expect(detailCode).toContain('export type Res = __DuneSharedTypes.User;');
    expect(detailCode).not.toContain('export interface User');
  });

  it('applies compatibleNumberString and uppercaseEnums to shared.ts', async () => {
    const output = path.join(tmpDir, 'apis');
    await generatePaths(
      apiConfigNormalizer({
        swaggerJSONPath: 'x.json',
        output,
        extractSharedTypes: true,
        compatibleNumberString: true,
        uppercaseEnums: true,
      }),
      makeState(makeSharedDoc()),
    );

    const sharedCode = await fs.readFile(
      path.join(output, 'shared.ts'),
      'utf8',
    );
    expect(sharedCode).toContain('id: number | string;');
    expect(sharedCode).toContain('status: "ACTIVE" | "INACTIVE";');
  });

  it('counts only effective generated schemas and executes the custom response transformer once per response', async () => {
    const output = path.join(tmpDir, 'apis');
    const base = makeSharedDoc() as unknown as {
      components: object;
      openapi: string;
      info: object;
    };
    const input = {
      type: 'object',
      properties: {
        data: { $ref: '#/components/schemas/User' },
        other: { $ref: '#/components/schemas/UnusedModel' },
      },
    };
    const operation = (schema: object) => ({
      summary: 'test',
      responses: {
        200: { description: 'ok', content: { 'application/json': { schema } } },
        400: {
          description: 'ignored',
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/User' },
            },
          },
        },
      },
    });
    const doc = {
      ...base,
      paths: {
        '/first': { get: operation(input) },
        '/second': {
          get: operation({
            type: 'object',
            properties: {
              data: { type: 'boolean' },
              other: { $ref: '#/components/schemas/User' },
            },
          }),
        },
      },
    };
    const transformer = vi.fn((schema) => schema.properties?.data ?? schema);
    expect(
      await generatePaths(
        apiConfigNormalizer({
          swaggerJSONPath: 'x.json',
          output,
          extractSharedTypes: true,
          responseSchemaTransformer: transformer,
          compatibleNumberString: true,
          uppercaseEnums: true,
          enableEnums: true,
        }),
        makeState(doc),
      ),
    ).toEqual({ hasPaths: true, generatedCount: 2, skippedCount: 0 });
    expect(transformer).toHaveBeenCalledTimes(2);
    await expect(fs.access(path.join(output, 'shared.ts'))).rejects.toThrow();
    const first = await fs.readFile(path.join(output, 'first/get.ts'), 'utf8');
    expect(first).toContain('export type Res = User;');
    expect(first).toContain('export interface Address');
    expect(first).not.toContain('UnusedModel');
    expect(first).toContain('id: number | string;');
    expect(first).toContain('status: "ACTIVE" | "INACTIVE"');
    expect(first).toContain('status: ["ACTIVE", "INACTIVE"]');
  });
  it('keeps inline types and does not emit shared.ts when disabled', async () => {
    const output = path.join(tmpDir, 'apis');
    await generatePaths(
      apiConfigNormalizer({
        swaggerJSONPath: 'x.json',
        output,
        extractSharedTypes: false,
      }),
      makeState(makeSharedDoc()),
    );

    await expect(fs.access(path.join(output, 'shared.ts'))).rejects.toThrow();
    const listCode = await fs.readFile(
      path.join(output, 'users', 'get.ts'),
      'utf8',
    );
    expect(listCode).toContain('export interface User');
  });
});

it('compiles shared aliases, direct refs and nested JSON pointers from a bundled document', async () => {
  const output = path.join(tmpDir, 'apis');
  const doc = {
    openapi: '3.0.0',
    info: { title: 'Regression', version: '1' },
    components: {
      schemas: {
        Req: { type: 'object', properties: { name: { type: 'string' } } },
        Res: { type: 'object', properties: { id: { type: 'integer' } } },
        Payload: {
          type: 'object',
          properties: {
            value: { $ref: '#/components/schemas/Req/properties/name' },
          },
        },
        Union: {
          oneOf: [
            { $ref: '#/components/schemas/Req' },
            { $ref: '#/components/schemas/Res' },
          ],
        },
        Wrapper: {
          type: 'object',
          properties: { data: { $ref: '#/components/schemas/Res' } },
        },
      },
    },
    paths: Object.fromEntries(
      [
        ['direct', { $ref: '#/components/schemas/Res' }],
        ['wrapped', { $ref: '#/components/schemas/Wrapper' }],
        ['nested', { $ref: '#/components/schemas/Payload' }],
        [
          'nested-direct',
          {
            type: 'object',
            properties: {
              data: { $ref: '#/components/schemas/Req/properties/name' },
            },
          },
        ],
        ['union', { $ref: '#/components/schemas/Union' }],
        ['mixed/{id}', { $ref: '#/components/schemas/Res' }],
      ].map(([name, schema]) => [
        `/${name}`,
        {
          post: {
            ...(name === 'mixed/{id}'
              ? {
                  parameters: [
                    {
                      name: 'id',
                      in: 'path',
                      required: true,
                      schema: { type: 'integer' },
                    },
                    { name: 'search', in: 'query', schema: { type: 'string' } },
                  ],
                }
              : {}),
            requestBody: {
              required: true,
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/Req' },
                },
              },
            },
            responses: {
              200: {
                description: 'ok',
                content: { 'application/json': { schema } },
              },
            },
          },
        },
      ]),
    ),
  };
  const swaggerJSONPath = path.join(tmpDir, 'api.json');
  await fs.writeFile(swaggerJSONPath, JSON.stringify(doc));
  const config = apiConfigNormalizer({
    swaggerJSONPath,
    output,
    extractSharedTypes: true,
  });
  const result = await generatePaths(config, await parseSwagger(config));
  expect(result).toEqual({
    hasPaths: true,
    generatedCount: 6,
    skippedCount: 0,
  });
  const direct = path.join(output, 'direct/post.ts');
  const wrapped = path.join(output, 'wrapped/post.ts');
  const nested = path.join(output, 'nested/post.ts');
  expect(await fs.readFile(direct, 'utf8')).toContain(
    'export type Req = __DuneSharedTypes.Req;',
  );
  expect(await fs.readFile(direct, 'utf8')).toContain(
    'export type Res = __DuneSharedTypes.Res;',
  );
  expect(await fs.readFile(wrapped, 'utf8')).toContain(
    'export type Res = __DuneSharedTypes.Res;',
  );
  expect(await fs.readFile(nested, 'utf8')).toContain(
    'export type Res = Payload;',
  );
  const nestedDirect = path.join(output, 'nested-direct/post.ts');
  const union = path.join(output, 'union/post.ts');
  const mixed = path.join(output, 'mixed/{id}/post.ts');
  expect(await fs.readFile(nestedDirect, 'utf8')).toContain(
    'export type Res = __DuneSharedTypes.ReqPropertiesName;',
  );
  expect(await fs.readFile(union, 'utf8')).toContain(
    'export type Res = Union;',
  );
  const mixedCode = await fs.readFile(mixed, 'utf8');
  expect(mixedCode).toContain('id: number;');
  expect(mixedCode).toContain('name?: string;');
  expect(mixedCode).toContain('search?: string;');
  expect(mixedCode).toContain('toRequest: ({ id, search, ...body })');
  const shared = path.join(output, 'shared.ts');
  expect(await fs.readFile(nested, 'utf8')).toContain(
    'value?: __DuneSharedTypes.ReqPropertiesName',
  );
  expect(await fs.readFile(shared, 'utf8')).not.toContain('interface Payload');
  const stub = path.join(output, 'runtime.d.ts');
  await fs.writeFile(
    stub,
    "declare module '@dune2/tools/rq' { export class RequestBuilder<Req, Res> { constructor(options: {url: string; method: string; toRequest?: (input: Req) => unknown}); } }",
  );
  const tsc = path.resolve(
    import.meta.dirname,
    '../../../node_modules/typescript/bin/tsc',
  );
  const tsConfig = path.join(output, 'tsconfig.json');
  await fs.writeFile(
    tsConfig,
    JSON.stringify({
      compilerOptions: {
        noEmit: true,
        strict: true,
        skipLibCheck: true,
        target: 'esnext',
        module: 'esnext',
        moduleResolution: 'bundler',
        types: [],
      },
      files: [
        direct,
        wrapped,
        nested,
        nestedDirect,
        union,
        mixed,
        shared,
        stub,
      ],
    }),
  );
  execFileSync(process.execPath, [tsc, '-p', tsConfig], { stdio: 'pipe' });
});

it('keeps structurally similar but differently constrained models separate and shares recursive dependencies', async () => {
  const output = path.join(tmpDir, 'apis');
  const ref = (model: string) => ({ $ref: '#/components/schemas/' + model });
  const model = (schema: object) => ({
    type: 'object',
    properties: { value: schema },
    required: ['value'],
  });
  const op = (schema: object) => ({
    responses: {
      200: { description: 'ok', content: { 'application/json': { schema } } },
    },
  });
  const doc = {
    openapi: '3.0.0',
    info: { title: 'Test', version: '1' },
    components: {
      schemas: {
        Small: model({ type: 'integer', minimum: 0, maximum: 10 }),
        Large: model({ type: 'integer', minimum: 0, maximum: 100 }),
        RecursiveA: model(ref('RecursiveB')),
        RecursiveB: { type: 'object', properties: { back: ref('RecursiveA') } },
      },
    },
    paths: {
      '/small': { get: op(ref('Small')) },
      '/large': { get: op(ref('Large')) },
      '/tree-a': { get: op(ref('RecursiveA')) },
      '/tree-b': { get: op(ref('RecursiveB')) },
    },
  };
  expect(
    await generatePaths(
      apiConfigNormalizer({
        swaggerJSONPath: 'x.json',
        output,
        extractSharedTypes: true,
      }),
      makeState(doc),
    ),
  ).toEqual({ hasPaths: true, generatedCount: 4, skippedCount: 0 });
  const shared = await fs.readFile(path.join(output, 'shared.ts'), 'utf8');
  expect(shared).toContain('export interface RecursiveA');
  expect(shared).toContain('export interface RecursiveB');
  expect(shared).toContain('value: RecursiveB');
  expect(shared).toContain('back?: RecursiveA');
  expect(shared).not.toMatch(/Small|Large/);
  expect(
    await fs.readFile(path.join(output, 'small/get.ts'), 'utf8'),
  ).toContain('export interface Small');
  expect(
    await fs.readFile(path.join(output, 'large/get.ts'), 'utf8'),
  ).toContain('export interface Large');
});

it('retains omitted shared alias descriptions on nested properties without overriding local documentation', async () => {
  const output = path.join(tmpDir, 'apis');
  const ref = (name: string, description?: string) => ({
    $ref: '#/components/schemas/' + name,
    ...(description === undefined ? {} : { description }),
  });
  const page = (description: string) => ({
    type: 'object',
    description,
    properties: { page: { type: 'integer', description: '页码' } },
    required: ['page'],
  });
  const op = (schema: object) => ({
    responses: {
      200: { description: 'ok', content: { 'application/json': { schema } } },
    },
  });
  const doc = {
    openapi: '3.0.0',
    info: { title: 'Description regression', version: '1' },
    components: {
      schemas: {
        DirectPage: page('直接分页'),
        NestedPage: page('嵌套分页'),
        InlinePage: page('内联分页'),
        Wrapper: {
          type: 'object',
          properties: {
            inherited: ref('NestedPage'),
            override: ref('NestedPage', '局部描述'),
          },
        },
      },
    },
    paths: {
      '/direct': { get: op(ref('DirectPage')) },
      '/wrapped': { get: op(ref('Wrapper')) },
      '/inline': {
        get: op({
          type: 'object',
          properties: {
            inherited: ref('InlinePage'),
            override: ref('InlinePage', '内联局部描述'),
          },
        }),
      },
    },
  };
  expect(
    await generatePaths(
      apiConfigNormalizer({
        swaggerJSONPath: 'x.json',
        output,
        extractSharedTypes: true,
      }),
      makeState(doc),
    ),
  ).toEqual({ hasPaths: true, generatedCount: 3, skippedCount: 0 });
  const shared = await fs.readFile(path.join(output, 'shared.ts'), 'utf8');
  expect(shared).toContain('export interface DirectPageShape');
  expect(shared).not.toMatch(
    /export type (DirectPage|NestedPage|InlinePage)\b/,
  );
  const direct = await fs.readFile(path.join(output, 'direct/get.ts'), 'utf8');
  expect(direct).toMatch(
    /\/\*\* 直接分页 \*\/\s+export type Res = __DuneSharedTypes\.DirectPageShape;/,
  );
  const wrapped = await fs.readFile(
    path.join(output, 'wrapped/get.ts'),
    'utf8',
  );
  expect(wrapped).toMatch(
    /\/\*\* 嵌套分页 \*\/\s+inherited\?: __DuneSharedTypes\.DirectPageShape;/,
  );
  expect(wrapped).toMatch(
    /\/\*\* 局部描述 \*\/\s+override\?: __DuneSharedTypes\.DirectPageShape;/,
  );
  const inline = await fs.readFile(path.join(output, 'inline/get.ts'), 'utf8');
  expect(inline).toMatch(
    /\/\*\* 内联分页 \*\/\s+inherited\?: __DuneSharedTypes\.DirectPageShape;/,
  );
  expect(inline).toMatch(
    /\/\*\* 内联局部描述 \*\/\s+override\?: __DuneSharedTypes\.DirectPageShape;/,
  );
});
