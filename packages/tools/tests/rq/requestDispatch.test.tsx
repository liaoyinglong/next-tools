import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RequestConfig } from '../../src/rq/options';
import { RequestBuilder } from '../../src/rq/RequestBuilder';

const clients: QueryClient[] = [];

function setupClient() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  clients.push(client);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, wrapper };
}

afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
});

describe('RequestBuilder compatibility', () => {
  it('dispatches queries and mutations through a subclass request override', async () => {
    const requestFn = vi.fn().mockResolvedValue('ok');

    class Api extends RequestBuilder<{ id: string }, string> {
      calls: string[] = [];

      override request<P extends { id: string }, T = string>(
        params: P,
        config?: RequestConfig,
      ) {
        this.calls.push(params.id);
        return super.request<P, T>(params, config);
      }
    }

    const { client, wrapper } = setupClient();
    const api = new Api({ url: '/items/{id}', requestFn });

    await api.request({ id: 'direct' });
    await api.fetchQuery({ id: 'fetch' }, { queryClient: client });
    await api.prefetchQuery({ id: 'prefetch' }, { queryClient: client });
    await api.ensureQueryData({ id: 'ensure' }, { queryClient: client });
    const customKey = ['custom', 'fetch', { id: 'wrong' }];
    await api.fetchQuery(
      { id: 'custom-fetch' },
      { queryClient: client, queryKey: customKey },
    );

    const query = renderHook(() => api.useQuery({ id: 'hook' }), { wrapper });
    await waitFor(() => expect(query.result.current.data).toBe('ok'));
    const customQuery = renderHook(
      () =>
        api.useQuery(
          { id: 'custom-hook' },
          { queryKey: ['custom', 'hook', { id: 'wrong' }] },
        ),
      { wrapper },
    );
    await waitFor(() => expect(customQuery.result.current.data).toBe('ok'));

    const mutation = renderHook(() => api.useMutation(), { wrapper });
    await act(async () => {
      await mutation.result.current.mutateAsync({ id: 'mutation' });
    });

    expect(api.calls).toEqual([
      'direct',
      'fetch',
      'prefetch',
      'ensure',
      'custom-fetch',
      'hook',
      'custom-hook',
      'mutation',
    ]);
    expect(requestFn.mock.calls.map(([config]) => config.url)).toEqual(
      api.calls.map((id) => `/items/${id}`),
    );
    expect(client.getQueryData(customKey)).toBe('ok');
  });

  it('keeps dependent queries disabled until the required parameter arrives', async () => {
    const { wrapper } = setupClient();
    const requestFn = vi.fn().mockResolvedValue('ok');
    const api = new RequestBuilder<{ id: string }, string>({
      url: '/items/{id}',
      requestFn,
    });

    const { result, rerender } = renderHook(
      ({ id }: { id?: string }) =>
        api.useQuery(id ? { id } : undefined, { enabled: !!id }),
      { wrapper, initialProps: { id: undefined as string | undefined } },
    );

    expect(result.current.fetchStatus).toBe('idle');
    expect(requestFn).not.toHaveBeenCalled();
    rerender({ id: '7' });
    await waitFor(() => expect(result.current.data).toBe('ok'));
    expect(requestFn).toHaveBeenCalledTimes(1);
    expect(requestFn).toHaveBeenCalledWith(
      expect.objectContaining({ url: '/items/7' }),
    );
    rerender({ id: undefined });
    expect(result.current.fetchStatus).toBe('idle');
    expect(requestFn).toHaveBeenCalledTimes(1);
  });

  it('separates GET/POST default keys and respects a fully custom cache key', async () => {
    const { client } = setupClient();
    const requestFn = vi.fn().mockImplementation(async ({ method, url }) => ({
      method,
      url,
    }));
    const get = new RequestBuilder<{ id: string }>({
      url: '/items/{id}',
      method: 'get',
      requestFn,
    });
    const post = new RequestBuilder<{ id: string }>({
      url: '/items/{id}',
      method: 'post',
      requestFn,
    });
    const params = { id: '7' };
    const options = { queryClient: client, staleTime: Infinity };
    expect(await get.fetchQuery(params, options)).toEqual({
      method: 'get',
      url: '/items/7',
    });
    expect(await post.fetchQuery(params, options)).toEqual({
      method: 'post',
      url: '/items/7',
    });
    const queryKey = ['custom', 'get', { id: '99' }];
    expect(await get.fetchQuery(params, { ...options, queryKey })).toEqual({
      method: 'get',
      url: '/items/7',
    });
    expect(client.getQueryData(queryKey)).toEqual({
      method: 'get',
      url: '/items/7',
    });
    expect(requestFn).toHaveBeenCalledTimes(3);
  });
});
