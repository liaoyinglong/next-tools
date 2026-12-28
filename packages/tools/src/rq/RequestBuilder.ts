import type {
  DefaultError,
  InvalidateOptions,
  QueryClient,
  QueryFunctionContext,
  RefetchOptions,
  UseMutationOptions,
} from '@tanstack/react-query';
import {
  noop,
  useMutation,
  useQuery,
  useSuspenseQuery,
} from '@tanstack/react-query';
import { fieldsMap, type FieldsMap } from '../factory/fieldsMap';
import { queryClient } from './defaultQueryClient';
import type {
  Basic,
  FetchQueryOptions,
  QueryClientBasic,
  RequestBuilderOptions,
  RequestArgs,
  RequestConfig,
  UseSuspenseQueryOptions,
  UseQueryOptions,
} from './options';
import { RequestBuilderBase } from './RequestBuilder.base';

export class RequestBuilder<Req = any, Res = any> extends RequestBuilderBase<
  Req,
  Res
> {
  constructor(options: RequestBuilderOptions<Req, Res>) {
    super(options);
    this.defaultQueryFn = this.defaultQueryFn.bind(this);
  }

  /**
   * 正常入口默认使用包内共享的 queryClient
   * （react-server 入口保持基类的 null，需要显式注入）
   */
  static queryClientFactory: (() => QueryClient) | null = () => queryClient;

  //#region query

  async defaultQueryFn<T = Res>(ctx: QueryFunctionContext): Promise<T> {
    const queryKey = ctx.queryKey as [url: string, method: string, Req];

    return this.queryFnFor(queryKey[2])<T>(ctx);
  }

  private queryFnFor(params: Req | undefined) {
    return <T = Res>(ctx: QueryFunctionContext): Promise<T> =>
      // Query keys are runtime values; keep dispatch through the public
      // request() method so subclasses can still intercept every request.
      this.request<Req, T>(
        ...([
          params,
          {
            signal: ctx.signal,
            meta: ctx.meta,
            requestFn: ctx.meta?.['requestFn'] as never,
          },
        ] as RequestArgs<Req, RequestConfig>),
      );
  }

  /**
   * 对 useQuery 的封装
   * 获取数据的时候可以直接调用这个
   * 依赖查询允许动态 enabled；参数缺失时调用方必须禁用查询，
   * 不要在参数尚未准备好时手动 refetch。
   * @see https://tanstack.com/query/v4/docs/guides/queries
   */
  useQuery<TData = Res, TEnabled extends boolean = boolean>(
    ...args:
      | RequestArgs<Req, UseQueryOptions<Res, TData>>
      | [
          params: Req | undefined,
          options: UseQueryOptions<Res, TData> & {
            enabled: TEnabled & ([TEnabled] extends [true] ? never : unknown);
          },
        ]
  ) {
    const [params, options] = args;
    const { useQueryOptions } = this.options;
    const res = useQuery({
      queryFn:
        options?.queryKey || useQueryOptions?.queryKey
          ? this.queryFnFor(params)
          : this.defaultQueryFn,
      queryKey: this.getQueryKey(params),
      ...useQueryOptions,
      ...(options as any),
      meta: this.normalizeMeta(options),
    });
    return res as ReturnType<typeof useQuery<Res, DefaultError, TData>>;
  }

  /**
   * 对 useSuspenseQuery 的封装
   * 获取数据的时候可以直接调用这个
   * @see https://tanstack.com/query/latest/docs/framework/react/reference/useSuspenseQuery
   */
  useSuspenseQuery<TData = Res>(
    ...args: RequestArgs<Req, UseSuspenseQueryOptions<Res, TData>>
  ) {
    const [params, options] = args;
    const { useSuspenseQueryOptions } = this.options;
    const res = useSuspenseQuery({
      queryFn:
        options?.queryKey || useSuspenseQueryOptions?.queryKey
          ? this.queryFnFor(params)
          : this.defaultQueryFn,
      queryKey: this.getQueryKey(params),
      ...useSuspenseQueryOptions,
      ...(options as any),
      meta: this.normalizeMeta(options),
    });
    return res as ReturnType<typeof useSuspenseQuery<Res, DefaultError, TData>>;
  }

  /**
   * 用来预请求接口
   * @see https://tanstack.com/query/v4/docs/guides/prefetching
   */
  prefetchQuery(...args: RequestArgs<Req, FetchQueryOptions<Res>>) {
    // 与 fetchQuery 相同，但吞掉结果和错误（等价于已废弃的 queryClient.prefetchQuery）
    return this.fetchQuery(...args)
      .then(noop)
      .catch(noop);
  }

  /**
   * 用来请求接口
   * @see https://tanstack.com/query/v5/docs/reference/QueryClient#queryclientquery
   */
  fetchQuery(...args: RequestArgs<Req, FetchQueryOptions<Res>>) {
    const [params, options] = args;
    const queryClient = this.ensureQueryClient(options);
    return queryClient.query({
      queryKey: this.getQueryKey(params),
      queryFn: options?.queryKey
        ? this.queryFnFor(params)
        : this.defaultQueryFn,
      ...options,
      meta: this.normalizeMeta(options),
    });
  }
  invalidateQuery(
    params?: Req,
    options?: InvalidateOptions & QueryClientBasic,
  ) {
    const queryClient = this.ensureQueryClient(options);
    return queryClient.invalidateQueries({
      queryKey: this.getQueryKey(params),
      ...options,
    });
  }
  refetchQueries(params?: Req, options?: RefetchOptions & QueryClientBasic) {
    const queryClient = this.ensureQueryClient(options);
    return queryClient.refetchQueries({
      queryKey: this.getQueryKey(params),
      ...options,
    });
  }

  /**
   * https://tanstack.com/query/v5/docs/react/reference/QueryClient#queryclientgetquerydata
   */
  getQueryData(params?: Req, option?: QueryClientBasic) {
    const queryClient = this.ensureQueryClient(option);
    return queryClient.getQueryData(this.getQueryKey(params));
  }

  /**
   * https://tanstack.com/query/v5/docs/react/reference/QueryClient#queryclientsetquerydata
   */
  setQueryData(params?: Req, data?: Res, option?: QueryClientBasic) {
    const queryClient = this.ensureQueryClient(option);
    return queryClient.setQueryData(this.getQueryKey(params), data);
  }

  /**
   * https://tanstack.com/query/v5/docs/react/reference/QueryClient#queryclientensurequerydata
   */
  ensureQueryData(...args: RequestArgs<Req, FetchQueryOptions<Res>>) {
    const [params, option] = args;
    const queryClient = this.ensureQueryClient(option);
    // 等价于已废弃的 queryClient.ensureQueryData：有缓存直接返回，没有才请求
    return queryClient.query({
      queryKey: this.getQueryKey(params),
      queryFn: option?.queryKey ? this.queryFnFor(params) : this.defaultQueryFn,
      ...option,
      staleTime: 'static',
      meta: this.normalizeMeta(option),
    });
  }
  //#endregion

  //#region mutation

  private getMutationFn(config?: Basic) {
    return (params: Req) =>
      this.request(
        ...([
          params,
          {
            ...config,
            meta: this.normalizeMeta(config),
          },
        ] as RequestArgs<Req, RequestConfig>),
      );
  }

  /**
   * 对 useMutation 的封装
   * 提交数据的时候可以直接调用这个
   * @see https://tanstack.com/query/v4/docs/guides/mutations
   */
  useMutation(options?: UseMutationOptions<Res, unknown, Req> & Basic) {
    return useMutation({
      mutationKey: this.getQueryKey(),
      mutationFn: this.getMutationFn(options),
      ...this.options.useMutationOptions,
      ...options,
    });
  }
  //#endregion

  reqFields = fieldsMap as FieldsMap<Req>;
  resFields = fieldsMap as FieldsMap<Res>;
}
