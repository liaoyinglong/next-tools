import {
  createClientOnlyFn,
  createIsomorphicFn,
  createServerOnlyFn,
} from 'stub';

export const getMessage = createIsomorphicFn()
  .server(() => createServerOnlyFn(() => 'server-secret'))
  .client(() => createClientOnlyFn(() => 'client-message'));

export const getEnvironment = createIsomorphicFn()
  .client(() => ({
    read: createClientOnlyFn(() => window.location.href),
  }))
  .server(() => ({
    read: createServerOnlyFn(() => process.env.DEPLOYMENT),
  }));
