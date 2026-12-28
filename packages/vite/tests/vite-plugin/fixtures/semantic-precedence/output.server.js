import {
  createClientOnlyFn,
  createIsomorphicFn,
  createServerOnlyFn,
} from 'stub';

export const value = (() => 10)();

export const name = (() => {
  throw new Error(
    'createClientOnlyFn() functions can only be called on the client!',
  );
}).name;

export const serverName = (() => 3).name;

export const doubled = 2 * (() => 3)();
