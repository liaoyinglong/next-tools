import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const cli = fileURLToPath(new URL('../dist/cli.mjs', import.meta.url));
let cwd: string;
const operation = {
  summary: 'Test',
  responses: { 200: { description: 'ok' } },
};
const document = (paths: object) => ({
  openapi: '3.0.0',
  info: { title: 'Test', version: '1' },
  paths,
});
const config = {
  swaggerJSONPath: './swagger.json',
  output: './apis',
  codeFormatterCmd: '',
};
const run = (...args: string[]) =>
  spawnSync(process.execPath, [cli, 'generateApi', ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 20000,
  });
const writeConfig = (api: object[], name = 'dune.config.ts') =>
  fs.writeFile(
    path.join(cwd, name),
    'export default ' + JSON.stringify({ api }),
  );
const writeDoc = (paths: object) =>
  fs.writeFile(path.join(cwd, 'swagger.json'), JSON.stringify(document(paths)));

beforeEach(async () => {
  cwd = await fs.mkdtemp(
    path.join(await fs.realpath(os.tmpdir()), 'dune-entry-'),
  );
});
afterEach(async () => {
  await fs.rm(cwd, { recursive: true, force: true });
});

describe('built CLI', () => {
  it('returns nonzero for missing config and missing input', async () => {
    expect(run().status).toBe(1);
    await writeConfig([config]);
    expect(run().status).toBe(1);
  });
  it('generates HEAD and OPTIONS, supports alternate config, dry-run and check', async () => {
    await writeConfig([config], 'alternate.ts');
    await writeDoc({
      '/users': { get: operation, head: operation, options: operation },
    });
    const args = ['--config', 'alternate.ts', '--all'];
    expect(run(...args, '--dry-run').status).toBe(0);
    await expect(fs.access(path.join(cwd, 'apis'))).rejects.toThrow();
    expect(run(...args, '--check').status).toBe(1);
    expect(run(...args).status).toBe(0);
    expect(await fs.readdir(path.join(cwd, 'apis/users'))).toEqual([
      'get.ts',
      'head.ts',
      'options.ts',
    ]);
    expect(run(...args, '--check').status).toBe(0);
    await writeDoc({ '/users': { get: operation } });
    expect(run(...args, '--check').status).toBe(1);
    expect(await fs.readdir(path.join(cwd, 'apis/users'))).toEqual([
      'get.ts',
      'head.ts',
      'options.ts',
    ]);
    expect(run(...args).status).toBe(0);
    expect(await fs.readdir(path.join(cwd, 'apis/users'))).toEqual(['get.ts']);
  });
  it('formats with oxfmt even in gitignored generated directories', async () => {
    await fs.writeFile(path.join(cwd, '.gitignore'), '*\n');
    await fs.mkdir(path.join(cwd, '.git'));
    const formatter = fileURLToPath(
      new URL('../../../node_modules/.bin/oxfmt', import.meta.url),
    );
    await writeConfig([{ ...config, codeFormatterCmd: formatter }]);
    await writeDoc({ '/users': { get: operation } });
    expect(run().status).toBe(0);
    expect(run('--check').status).toBe(0);
  });
  it('rejects filename collisions and preserves user-owned files', async () => {
    await writeConfig([config]);
    await writeDoc({ '/users:search': { get: operation } });
    expect(run().status).toBe(0);
    await fs.writeFile(path.join(cwd, 'apis/.gitignore'), 'swagger*.json\n');
    await writeDoc({
      '/users:search': { get: operation },
      '/users_search': { get: operation },
    });
    expect(run().status).toBe(1);
    await writeDoc({ '/users': { get: operation } });
    expect(run().status).toBe(0);
    expect(await fs.readFile(path.join(cwd, 'apis/.gitignore'), 'utf8')).toBe(
      'swagger*.json\n',
    );
    await expect(
      fs.access(path.join(cwd, 'apis/users_search/get.ts')),
    ).rejects.toThrow();
  });
  it('respects disabled configs and requires explicit multi-config selection in CI', async () => {
    await writeDoc({ '/users': { get: operation } });
    await writeConfig([{ ...config, enabled: false }]);
    expect(run().status).toBe(0);
    await expect(fs.access(path.join(cwd, 'apis'))).rejects.toThrow();
    await writeConfig([config, { ...config, output: './other' }]);
    expect(run().status).toBe(1);
    expect(run('--only', './other').status).toBe(0);
    await expect(fs.access(path.join(cwd, 'apis'))).rejects.toThrow();
    expect(run('--all').status).toBe(0);
  });
});
