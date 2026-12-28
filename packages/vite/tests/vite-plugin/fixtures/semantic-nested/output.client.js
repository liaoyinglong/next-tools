import {
  createClientOnlyFn,
  createIsomorphicFn,
  createServerOnlyFn,
} from 'stub';

export const getMessage = () => () => 'client-message';

export const getEnvironment = () => ({
  read: () => window.location.href,
});
