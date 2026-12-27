import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { spawnMock } = vi.hoisted(() => ({ spawnMock: vi.fn() }));

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return { ...actual, spawn: spawnMock };
});

// formatter 通过 spawn 运行，返回一个会发出 exit 事件的伪子进程
const makeChild = (code: number, signal: string | null = null) => {
  const child = new EventEmitter();
  queueMicrotask(() => child.emit('exit', code, signal));
  return child;
};

vi.mock('../src/shared/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/shared/config')>();
  return { ...actual, getConfig: vi.fn() };
});

vi.mock('../src/shared/promptConfigEnable', () => ({
  promptApiConfigEnable: vi.fn(),
}));

import { generateApi, generatePaths } from '../src/commands/generateApi';
import { runCodeFormatter } from '../src/commands/generateApi/formatter';
import { parseSwagger } from '../src/commands/generateApi/parseSwagger';
import { getConfig } from '../src/shared/config';
import { apiConfigNormalizer } from '../src/shared/config/normalizeConfig';
import { promptApiConfigEnable } from '../src/shared/promptConfigEnable';

const makeDoc = () =>
  ({
    openapi: '3.0.0',
    info: { title: 'test', version: '1.0.0' },
    paths: {
      '/users:search': {
        get: {
          summary: '搜索用户',
          operationId: 'searchUsers',
          parameters: [
            {
              name: 'q',
              in: 'query',
              description: '关键字',
              schema: { type: 'string', default: 'placeholder' },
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
                      name: { type: 'string', default: '' },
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

const makeState = (parsed: unknown) =>
  ({ parsed, parser: { $refs: new Map() } }) as never;

let tmpDir: string;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dune-cli-test-'));
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  await fs.rm(tmpDir, { recursive: true, force: true });
});

describe('parseSwagger', () => {
  it('fetches remote documents and strips default keywords', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => makeDoc(),
    });
    vi.stubGlobal('fetch', fetchMock);

    const config = apiConfigNormalizer({
      swaggerJSONPath: 'https://example.com/openapi.json',
      output: path.join(tmpDir, 'apis'),
    });
    const state = await parseSwagger(config);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://example.com/openapi.json');
    expect(init.signal).toBeInstanceOf(AbortSignal);

    const doc = state.parsed as never as {
      paths: Record<string, { get: { parameters: { schema: object }[] } }>;
    };
    expect(Object.keys(doc.paths)).toEqual(['/users:search']);
    // default 会在生成类型前被深度移除，避免交叉类型污染
    expect(doc.paths['/users:search'].get.parameters[0].schema).toEqual({
      type: 'string',
    });
    expect(JSON.parse(state.remoteSwaggerSnapshot!)).toEqual(makeDoc());
    expect(state.remoteBundleSnapshot).toBeUndefined();
  });

  it('uses root authentication headers and custom fetch', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => makeDoc() });
    await parseSwagger(
      apiConfigNormalizer({
        swaggerJSONPath: 'https://example.com/openapi.json',
        remoteFetch: {
          headers: { Authorization: 'Bearer synthetic-token' },
          timeout: 1000,
          fetch,
        },
      }),
    );
    expect(fetch).toHaveBeenCalledWith(
      'https://example.com/openapi.json',
      expect.objectContaining({
        headers: { Authorization: 'Bearer synthetic-token' },
        signal: expect.any(AbortSignal),
      }),
    );
  });

  it('rejects when the remote document responds with an error status', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        statusText: 'Not Found',
      }),
    );

    await expect(
      parseSwagger(
        apiConfigNormalizer({
          swaggerJSONPath: 'https://example.com/missing.json',
          output: path.join(tmpDir, 'apis'),
        }),
      ),
    ).rejects.toThrow('HTTP 404 Not Found');
  });

  it('loads local documents from disk without fetching', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const swaggerPath = path.join(tmpDir, 'openapi.json');
    await fs.writeFile(swaggerPath, JSON.stringify(makeDoc()));

    const state = await parseSwagger(
      apiConfigNormalizer({
        swaggerJSONPath: swaggerPath,
        output: path.join(tmpDir, 'apis'),
      }),
    );

    expect(fetchMock).not.toHaveBeenCalled();
    expect(state.remoteSwaggerSnapshot).toBeUndefined();
    expect(state.remoteBundleSnapshot).toBeUndefined();
    expect(
      Object.keys((state.parsed as never as { paths: object }).paths),
    ).toEqual(['/users:search']);
  });

  it('rejects when a local document does not exist', async () => {
    await expect(
      parseSwagger(
        apiConfigNormalizer({
          swaggerJSONPath: path.join(tmpDir, 'nope.json'),
          output: path.join(tmpDir, 'apis'),
        }),
      ),
    ).rejects.toThrow();
  });
});

describe('generatePaths', () => {
  it('writes one file per operation with a sanitized path', async () => {
    const output = path.join(tmpDir, 'apis');
    const result = await generatePaths(
      apiConfigNormalizer({ swaggerJSONPath: 'x.json', output }),
      makeState(makeDoc()),
    );

    expect(result).toEqual({
      hasPaths: true,
      generatedCount: 1,
      skippedCount: 0,
    });

    const file = path.join(output, 'users_search', 'get.ts');
    const code = await fs.readFile(file, 'utf8');
    expect(code).toContain("url: '/users:search'");
    expect(code).toContain('export const usersSearchGetApi');
    expect(code).toContain('export namespace usersSearchGetApi');
    // default 值不得泄漏进生成的类型
    expect(code).not.toContain('default:');
  });

  it('emits .js files when enableTs is off', async () => {
    const output = path.join(tmpDir, 'apis');
    await generatePaths(
      apiConfigNormalizer({
        swaggerJSONPath: 'x.json',
        output,
        enableTs: false,
      }),
      makeState(makeDoc()),
    );

    await expect(
      fs.access(path.join(output, 'users_search', 'get.js')),
    ).resolves.toBeUndefined();
  });

  it('reports hasPaths false for documents without paths', async () => {
    const result = await generatePaths(
      apiConfigNormalizer({
        swaggerJSONPath: 'x.json',
        output: path.join(tmpDir, 'apis'),
      }),
      makeState({ openapi: '3.0.0', info: { title: 't', version: '1' } }),
    );

    expect(result).toEqual({
      hasPaths: false,
      generatedCount: 0,
      skippedCount: 0,
    });
  });

  it('counts paths whose path item is undefined as skipped', async () => {
    const result = await generatePaths(
      apiConfigNormalizer({
        swaggerJSONPath: 'x.json',
        output: path.join(tmpDir, 'apis'),
      }),
      makeState({
        openapi: '3.0.0',
        info: { title: 't', version: '1' },
        paths: { '/broken': null },
      }),
    );

    expect(result).toEqual({
      hasPaths: true,
      generatedCount: 0,
      skippedCount: 1,
    });
  });
});

describe('runCodeFormatter', () => {
  it('resolves true without running a command when none is configured', async () => {
    const config = apiConfigNormalizer({ swaggerJSONPath: 'x.json' });
    config.codeFormatterCmd = undefined;

    await expect(runCodeFormatter(config)).resolves.toBe(true);
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it('resolves true when the configured command succeeds', async () => {
    spawnMock.mockImplementation(() => makeChild(0));

    const output = path.join(tmpDir, 'apis');
    const config = apiConfigNormalizer({
      swaggerJSONPath: 'x.json',
      output,
      codeFormatterCmd: 'fake-fmt',
    });

    await expect(runCodeFormatter(config)).resolves.toBe(true);
    expect(spawnMock).toHaveBeenCalledWith(
      'fake-fmt',
      [output],
      expect.objectContaining({ shell: false }),
    );
  });

  it('resolves false when the configured command fails', async () => {
    spawnMock.mockImplementation(() => makeChild(1));

    const config = apiConfigNormalizer({
      swaggerJSONPath: 'x.json',
      output: path.join(tmpDir, 'apis'),
      codeFormatterCmd: 'fake-fmt',
    });

    await expect(runCodeFormatter(config)).resolves.toBe(false);
  });

  it('resolves false when the configured command cannot be spawned', async () => {
    spawnMock.mockImplementation(() => {
      const child = new EventEmitter();
      queueMicrotask(() => child.emit('error', new Error('ENOENT')));
      return child;
    });

    const config = apiConfigNormalizer({
      swaggerJSONPath: 'x.json',
      output: path.join(tmpDir, 'apis'),
      codeFormatterCmd: 'missing-fmt',
    });

    await expect(runCodeFormatter(config)).resolves.toBe(false);
  });
});

describe('generateApi', () => {
  it('removes only generated files and formats staged output once', async () => {
    const output = path.join(tmpDir, 'apis');
    await fs.mkdir(output, { recursive: true });
    const staleFile = path.join(output, 'stale.ts');
    await fs.writeFile(
      staleFile,
      '// do not edit this file manually, it will be overwritten by @dune2/cli\nstale',
    );
    await fs.writeFile(path.join(output, '.gitignore'), 'swagger*.json\n');
    await fs.writeFile(path.join(output, 'notes.txt'), 'keep');

    const swaggerPath = path.join(tmpDir, 'openapi.json');
    await fs.writeFile(swaggerPath, JSON.stringify(makeDoc()));

    const config = apiConfigNormalizer({
      swaggerJSONPath: swaggerPath,
      output,
      codeFormatterCmd: 'fake-fmt',
    });
    // 输出目录必须位于 config.cwd 内（resolveOutputDir 的包含性检查）
    vi.mocked(getConfig).mockResolvedValue({
      api: [config],
      cwd: tmpDir,
    } as never);
    vi.mocked(promptApiConfigEnable).mockResolvedValue([config]);
    spawnMock.mockImplementation(() => makeChild(0));

    await generateApi();

    await expect(fs.access(staleFile)).rejects.toThrow();
    await expect(
      fs.readFile(path.join(output, '.gitignore'), 'utf8'),
    ).resolves.toBe('swagger*.json\n');
    await expect(
      fs.readFile(path.join(output, 'notes.txt'), 'utf8'),
    ).resolves.toBe('keep');
    await expect(
      fs.access(path.join(output, 'users_search', 'get.ts')),
    ).resolves.toBeUndefined();
    expect(spawnMock).toHaveBeenCalledTimes(1);
    expect(spawnMock.mock.calls[0][0]).toBe('fake-fmt');
    expect(spawnMock.mock.calls[0][1][0]).toContain('.dune-codegen-');
    await expect(
      fs.access(path.join(output, 'swagger.json')),
    ).rejects.toThrow();
  });

  const select = (...configs: ReturnType<typeof apiConfigNormalizer>[]) => {
    vi.mocked(getConfig).mockResolvedValue({
      api: configs,
      cwd: tmpDir,
    } as never);
    vi.mocked(promptApiConfigEnable).mockResolvedValue(configs);
    spawnMock.mockImplementation(() => makeChild(0));
  };
  const remote = (output: string) =>
    apiConfigNormalizer({
      swaggerJSONPath: 'https://example.com/api/openapi.json',
      output,
      codeFormatterCmd: 'fake-fmt',
    });
  const seedOutput = async (output: string) => {
    await fs.mkdir(output, { recursive: true });
    await fs.writeFile(
      path.join(output, 'old.ts'),
      '// do not edit this file manually, it will be overwritten by @dune2/cli\nold code',
    );
    await fs.writeFile(
      path.join(output, 'swagger.json'),
      '{"openapi":"3.0.0","old":true}\n',
    );
  };
  const expectPreviousOutput = async (output: string) => {
    await expect(
      fs.readFile(path.join(output, 'old.ts'), 'utf8'),
    ).resolves.toBe(
      '// do not edit this file manually, it will be overwritten by @dune2/cli\nold code',
    );
    await expect(
      fs.readFile(path.join(output, 'swagger.json'), 'utf8'),
    ).resolves.toBe('{"openapi":"3.0.0","old":true}\n');
    await expect(
      fs.access(path.join(output, 'users_search')),
    ).rejects.toThrow();
    expect(
      (await fs.readdir(path.dirname(output))).filter((name) =>
        name.startsWith('.dune-codegen-'),
      ),
    ).toEqual([]);
  };

  it('writes and updates the original remote Swagger next to generated code', async () => {
    const output = path.join(tmpDir, 'apis');
    await seedOutput(output);
    select(remote(output));
    const original = JSON.stringify(makeDoc(), null, 2) + '\n';
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => JSON.parse(original),
    });
    vi.stubGlobal('fetch', fetchMock);

    await generateApi();

    await expect(
      fs.readFile(path.join(output, 'swagger.json'), 'utf8'),
    ).resolves.toBe(original);
    await expect(
      fs.access(path.join(output, 'swagger.bundle.json')),
    ).rejects.toThrow();
    await expect(fs.access(path.join(output, 'old.ts'))).rejects.toThrow();
    expect(
      await fs.readFile(path.join(output, 'users_search', 'get.ts'), 'utf8'),
    ).not.toContain('default:');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(spawnMock.mock.calls[0][1][0]).toContain('.dune-codegen-');
    const next = {
      ...JSON.parse(original),
      info: { title: 'test', version: '2.0.0' },
    };
    fetchMock.mockResolvedValue({ ok: true, json: async () => next });
    await generateApi();
    expect(
      JSON.parse(await fs.readFile(path.join(output, 'swagger.json'), 'utf8'))
        .info.version,
    ).toBe('2.0.0');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('retains a bundled remote snapshot only for resolved external references', async () => {
    const output = path.join(tmpDir, 'apis');
    const doc = JSON.parse(JSON.stringify(makeDoc()));
    doc.paths['/users:search'].get.responses[200].content[
      'application/json'
    ].schema = { $ref: './payload.json' };
    const config = remote(output);
    const read = vi
      .fn()
      .mockResolvedValue(
        JSON.stringify({ type: 'string', default: 'original' }),
      );
    config.dereferenceSwaggerConfig = {
      resolve: {
        http: { order: 1, canRead: true, read },
      },
    };
    select(config);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      url: 'https://example.com/redirected/openapi.json',
      json: async () => structuredClone(doc),
    });
    vi.stubGlobal('fetch', fetchMock);

    await generateApi();

    expect(read).toHaveBeenCalledTimes(1);
    expect(read.mock.calls[0]?.[0]).toMatchObject({
      url: 'https://example.com/redirected/payload.json',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(
      JSON.parse(await fs.readFile(path.join(output, 'swagger.json'), 'utf8')),
    ).toEqual(doc);
    const bundled = JSON.parse(
      await fs.readFile(path.join(output, 'swagger.bundle.json'), 'utf8'),
    );
    expect(
      bundled.paths['/users:search'].get.responses[200].content[
        'application/json'
      ].schema,
    ).toEqual({ type: 'string', default: 'original' });
    const onlineCode = await fs.readFile(
      path.join(output, 'users_search', 'get.ts'),
      'utf8',
    );

    // Offline reproduction using the bundled snapshot already in the output.
    const offline = path.join(output, 'swagger.bundle.json');
    select(
      apiConfigNormalizer({
        swaggerJSONPath: offline,
        output,
        codeFormatterCmd: 'fake-fmt',
      }),
    );
    await generateApi();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await expect(fs.readFile(offline, 'utf8')).resolves.toBe(
      JSON.stringify(bundled, null, 2) + '\n',
    );
    await expect(
      fs.readFile(path.join(output, 'users_search', 'get.ts'), 'utf8'),
    ).resolves.toBe(onlineCode);
  });

  it.each(['http', 'invalid', 'parse'] as const)(
    'preserves previous code and Swagger after a %s error',
    async (failure) => {
      const output = path.join(tmpDir, 'apis');
      await seedOutput(output);
      select(remote(output));
      const invalidRef = JSON.parse(JSON.stringify(makeDoc()));
      invalidRef.paths['/users:search'].get.responses[200].content[
        'application/json'
      ].schema = { $ref: '#/components/schemas/Missing' };
      const response =
        failure === 'http'
          ? { ok: false, status: 503, statusText: 'Unavailable' }
          : {
              ok: true,
              json: async () =>
                failure === 'invalid' ? { message: 'bad' } : invalidRef,
            };
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));

      await generateApi();

      await expectPreviousOutput(output);
      expect(spawnMock).not.toHaveBeenCalled();
    },
  );

  it('preserves previous output on partial operation generation failure', async () => {
    const output = path.join(tmpDir, 'apis');
    await seedOutput(output);
    const config = remote(output);
    config.urlTransformer = (url) => {
      if (url === '/broken') throw new Error('broken operation');
      return url;
    };
    const doc = JSON.parse(JSON.stringify(makeDoc()));
    doc.paths['/broken'] = structuredClone(doc.paths['/users:search']);
    select(config);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, json: async () => doc }),
    );

    await generateApi();

    await expectPreviousOutput(output);
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it('rolls back when formatting fails, preserving the prior snapshot and code', async () => {
    const output = path.join(tmpDir, 'apis');
    await seedOutput(output);
    select(remote(output));
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, json: async () => makeDoc() }),
    );
    spawnMock.mockImplementation(() => makeChild(1));

    await generateApi();

    await expectPreviousOutput(output);
    expect(spawnMock.mock.calls[0][1][0]).toContain('.dune-codegen-');
  });

  it('does not overwrite a generated directory colliding with a snapshot filename', async () => {
    const output = path.join(tmpDir, 'apis');
    await seedOutput(output);
    select(remote(output));
    const doc = JSON.parse(JSON.stringify(makeDoc()));
    doc.paths['/swagger.json'] = structuredClone(doc.paths['/users:search']);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, json: async () => doc }),
    );

    await generateApi();

    await expectPreviousOutput(output);
  });

  it('does not publish a new directory when generation has no operations', async () => {
    const output = path.join(tmpDir, 'apis');
    select(remote(output));
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          openapi: '3.0.0',
          info: { title: 'empty', version: '1' },
          paths: {},
        }),
      }),
    );

    await generateApi();

    await expect(fs.access(output)).rejects.toThrow();
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it('preserves a local root and its referenced files inside the output', async () => {
    const output = path.join(tmpDir, 'apis');
    const swagger = path.join(output, 'swagger.json');
    const dependency = path.join(output, 'schemas', 'user.json');
    const doc = JSON.parse(JSON.stringify(makeDoc()));
    doc.paths['/users:search'].get.responses[200].content[
      'application/json'
    ].schema = { $ref: './schemas/user.json' };
    const original = JSON.stringify(doc);
    const depContent = '{"type":"string","default":"original"}';
    await fs.mkdir(path.dirname(dependency), { recursive: true });
    await fs.writeFile(swagger, original);
    await fs.writeFile(dependency, depContent);
    select(
      apiConfigNormalizer({
        swaggerJSONPath: swagger,
        output,
        codeFormatterCmd: 'fake-fmt',
      }),
    );
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await generateApi();

    await expect(fs.readFile(swagger, 'utf8')).resolves.toBe(original);
    await expect(fs.readFile(dependency, 'utf8')).resolves.toBe(depContent);
    await expect(
      fs.access(path.join(output, 'users_search', 'get.ts')),
    ).resolves.toBeUndefined();
    await expect(
      fs.access(path.join(output, 'swagger.bundle.json')),
    ).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects overlapping output directories without clearing either', async () => {
    const output = path.join(tmpDir, 'apis');
    const nested = path.join(output, 'nested');
    await seedOutput(output);
    await seedOutput(nested);
    select(remote(output), remote(nested));
    // Selecting only the parent must not erase the unselected child output.
    vi.mocked(promptApiConfigEnable).mockResolvedValue([remote(output)]);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await generateApi();

    await expect(
      fs.readFile(path.join(output, 'old.ts'), 'utf8'),
    ).resolves.toBe(
      '// do not edit this file manually, it will be overwritten by @dune2/cli\nold code',
    );
    await expect(
      fs.readFile(path.join(nested, 'old.ts'), 'utf8'),
    ).resolves.toBe(
      '// do not edit this file manually, it will be overwritten by @dune2/cli\nold code',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
