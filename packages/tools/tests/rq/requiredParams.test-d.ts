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
});
