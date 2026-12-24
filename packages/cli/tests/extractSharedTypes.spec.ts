import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  generatePaths,
  resolveSharedTypesImportPath,
} from '../src/commands/generateApi';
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
    expect(listCode).toContain("import type { User } from '../shared';");
    expect(listCode).toContain('export type Res = User[];');
    expect(listCode).not.toContain('export interface User');
    // enableEnums 仍基于原始 $ref 解析枚举值
    expect(listCode).toContain('status: ["active", "inactive"]');

    const detailCode = await fs.readFile(
      path.join(output, 'users', '{id}', 'get.ts'),
      'utf8',
    );
    expect(detailCode).toContain("import type { User } from '../../shared';");
    expect(detailCode).toContain('export type Res = User;');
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
