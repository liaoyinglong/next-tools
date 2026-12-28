import {
  createClientOnlyFn,
  createIsomorphicFn,
  createServerOnlyFn,
} from 'stub';

export const getMessage = () => () => 'server-secret';

export const getEnvironment = () => ({
  read: () => process.env.DEPLOYMENT,
});
