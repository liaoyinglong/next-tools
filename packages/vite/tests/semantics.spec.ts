import { describe, expect, it } from 'vitest';
import { dune2Vite } from '../src';

async function transform(
  code: string,
  consumer: 'client' | 'server' = 'client',
  id = 'example.js',
) {
  const plugin = dune2Vite({ consumer });
  const result = await (plugin.transform as any).handler(code, id);
  return result?.code ?? code;
}

describe('environment transform semantics', () => {
  it('transforms nested calls only in the selected branch', async () => {
    const source =
      'const f = createIsomorphicFn().server(() => createServerOnlyFn(() => "secret")).client(() => createClientOnlyFn(() => "browser"));';
    const client = await transform(source);
    expect(client).not.toContain('secret');
    expect(client).not.toContain('createClientOnlyFn');
    expect(new Function(client + ';return f()()')()).toBe('browser');
    const server = await transform(source, 'server');
    expect(server).not.toContain('browser');
    expect(server).not.toContain('createServerOnlyFn');
    expect(new Function(server + ';return f()()')()).toBe('secret');
  });
  it('preserves call and member precedence', async () => {
    const source =
      'const val = createIsomorphicFn().client(() => 1)(); const name = createClientOnlyFn(() => 2).name;';
    const code = await transform(source);
    expect(new Function(code + ';return [val, typeof name]')()).toEqual([
      1,
      'string',
    ]);
  });
  it('does not rewrite local helpers or parameters with identical names', async () => {
    const source =
      'function f(createServerOnlyFn) { return createServerOnlyFn(() => 1) } const g = createClientOnlyFn => createClientOnlyFn(() => 2); const result = createClientOnlyFn(() => 3)();';
    const code = await transform(source);
    expect(code).toContain('return createServerOnlyFn(() => 1)');
    expect(code).toContain('=> createClientOnlyFn(() => 2)');
    expect(
      new Function(code + ';return [f(fn=>fn()) , g(fn=>fn()),result]')(),
    ).toEqual([1, 2, 3]);
  });
  it('recognizes typed and destructured parameter bindings and block bindings', async () => {
    const source =
      'function f({createServerOnlyFn}: any) { return createServerOnlyFn(() => 1) } { const createClientOnlyFn = (fn: any) => fn; createClientOnlyFn(() => 2); } const result = createClientOnlyFn(() => 3)();';
    const code = await transform(source, 'client', 'example.ts');
    expect(code).toContain('return createServerOnlyFn(() => 1)');
    expect(code).toContain('createClientOnlyFn(() => 2)');
    expect(code).toContain('(() => 3)()');
  });
});
