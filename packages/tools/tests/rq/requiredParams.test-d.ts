import { describe, it, assertType } from 'vitest';
import { RequestBuilder } from '../../src/rq/RequestBuilder';
import { RequestBuilder as RSCBuilder } from '../../src/rq/RequestBuilder.react-server';

describe('required request parameters', () => {
  it('requires inputs at request and fetch entry points', () => {
    const api = new RequestBuilder<{ id: string }, number>({
      url: '/items/{id}',
    });
    // @ts-expect-error required id
    api.request();
    // @ts-expect-error required id
    api.fetchQuery();
    // @ts-expect-error required id
    api.prefetchQuery();
    // @ts-expect-error required id
    api.ensureQueryData();
    // @ts-expect-error required id
    api.useQuery();
    // @ts-expect-error required id
    api.useSuspenseQuery();
    api.useQuery(undefined, { enabled: false });
    // @ts-expect-error an omitted required parameter must explicitly be disabled
    api.useQuery(undefined);
    // @ts-expect-error cannot fetch with missing required parameters
    api.useQuery(undefined, {});
    // @ts-expect-error cannot fetch with missing required parameters
    api.useQuery(undefined, { enabled: true });
    assertType<Promise<number>>(api.request({ id: '1' }));
    api.fetchQuery({ id: '1' });
    api.invalidateQuery(); // intentionally supports the prefix key
    new RequestBuilder<{ page?: number }, number>({ url: '/items' }).request();
    new RequestBuilder<void, number>({ url: '/ping' }).fetchQuery();
    new RequestBuilder({ url: '/ping' }).request();
    const rsc = new RSCBuilder<{ id: string }, number>({ url: '/items/{id}' });
    // @ts-expect-error RSC shares the same request input contract
    rsc.request();
    rsc.request({ id: '1' });
  });

  it('permits dynamically enabled dependent queries with correctly typed inputs', () => {
    const api = new RequestBuilder<{ id: string }, number>({
      url: '/items/{id}',
    });
    const id = '' as string | undefined;
    const params = id ? { id } : undefined;
    assertType<number | undefined>(
      api.useQuery(params, { enabled: !!id }).data,
    );
    assertType<string | undefined>(
      api.useQuery(params, { enabled: !!id, select: String }).data,
    );
    assertType<string | undefined>(
      api.useQuery<string>(params, { enabled: !!id, select: String }).data,
    );
    // @ts-expect-error possibly undefined input requires an explicit enabled option
    api.useQuery(params);
    // @ts-expect-error dynamic enabled does not accept malformed request input
    api.useQuery({ id: 7 }, { enabled: !!id });
    // @ts-expect-error cannot query missing params with enabled: true
    api.useQuery(params, { enabled: true });
  });
});
