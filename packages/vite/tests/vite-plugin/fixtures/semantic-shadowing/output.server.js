import {
  createClientOnlyFn,
  createIsomorphicFn,
  createServerOnlyFn,
} from 'stub';

export function runWithLocal(createServerOnlyFn) {
  return createServerOnlyFn(() => 'local-server');
}

export const runWithParameter = (createClientOnlyFn) =>
  createClientOnlyFn(() => 'local-client');

export function runInBlock() {
  const createIsomorphicFn = () => ({
    client: (fn) => fn,
  });
  return createIsomorphicFn().client(() => 'local-isomorphic')();
}

export const readClient = () => {
  throw new Error(
    'createClientOnlyFn() functions can only be called on the client!',
  );
};

export const readServer = () => 'server';
