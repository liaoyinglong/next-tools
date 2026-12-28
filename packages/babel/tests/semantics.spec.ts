import { transformAsync } from '@babel/core';
import { describe, expect, it } from 'vitest';
import { createStorePlugin } from '../src/createStore';

async function compare(body: string, data: object, arg?: string) {
  const source = 'function App(key) { ' + body + ' }';
  const transformed = await transformAsync(source, {
    plugins: [createStorePlugin],
    configFile: false,
    babelrc: false,
  });
  const store = {
    useSnapshot: () => data,
    useShallowSnapshot: (selector: (data: object) => unknown) => selector(data),
  };
  const execute = (code: string) =>
    new Function('store', 'key', code + '\nreturn App(key);')(store, arg);
  expect(execute(transformed!.code!)).toEqual(execute(source));
}

describe('store transform preserves runtime behavior', () => {
  it('keeps dynamic property access in the original scope', () =>
    compare(
      'const state = store.useSnapshot(); return state[key];',
      { count: 42 },
      'count',
    ));
  it('supports destructuring defaults without hoisting a local fallback', () =>
    compare(
      'const {count = key} = store.useSnapshot(); return count;',
      {},
      'fallback',
    ));
  it('preserves null guards', () =>
    compare(
      'const state = store.useSnapshot(); return state.user && state.user.name;',
      { user: null },
    ));
  it('preserves conditional, optional and deferred reads', async () => {
    await compare(
      'const state = store.useSnapshot(); return key ? state.user.name : 0;',
      { user: null },
    );
    await compare(
      'const state = store.useSnapshot(); if (key) return state.user.name; return 0;',
      { user: null },
    );
    await compare(
      'const state = store.useSnapshot(); return (() => key && state.user.name)();',
      { user: null },
    );
    await compare(
      'const state = store.useSnapshot(); return state.user?.name;',
      { user: null },
    );
  });
  it('does not confuse a snapshot used as a computed key with the receiver', () =>
    compare('const state = store.useSnapshot(); return ({x: 2})[state];', {
      toString: () => 'x',
    }));
  it('keeps a reassigned snapshot binding intact', () =>
    compare(
      'let state = store.useSnapshot(); state = {count: 5}; return state.count;',
      { count: 42 },
    ));
});
