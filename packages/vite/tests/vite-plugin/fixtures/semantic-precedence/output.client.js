import {
  createClientOnlyFn,
  createIsomorphicFn,
  createServerOnlyFn,
} from 'stub';

export const value = (() => 20)();

export const name = (() => 2).name;

export const serverName = (() => {
  throw new Error(
    'createServerOnlyFn() functions can only be called on the server!',
  );
}).name;

export const doubled = 2 * (() => 4)();
