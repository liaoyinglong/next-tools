import {
  createClientOnlyFn,
  createIsomorphicFn,
  createServerOnlyFn,
} from 'stub';

export const value = createIsomorphicFn()
  .server(() => 10)
  .client(() => 20)();

export const name = createClientOnlyFn(() => 2).name;
export const serverName = createServerOnlyFn(() => 3).name;
export const doubled =
  2 *
  createIsomorphicFn()
    .server(() => 3)
    .client(() => 4)();
