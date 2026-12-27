import type { RequestFnParams } from '@dune2/tools/rq';

/** The backend returns {code,data}. Codegen defaults to the data schema,
 * so the transport must also unwrap data. */
export function createRequestFn(baseUrl: string, token: string) {
  return async function request<T>({
    url,
    method,
    params,
    data,
    headers,
    signal,
  }: RequestFnParams): Promise<T> {
    const target = new URL(url!, baseUrl);
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value !== undefined && value !== null)
        target.searchParams.set(key, String(value));
    }
    const requestHeaders = new Headers(headers);
    requestHeaders.set('Authorization', 'Bearer ' + token);
    let body: BodyInit | undefined;
    if (data instanceof FormData) {
      body = data; // fetch sets the multipart boundary.
    } else if (data !== undefined) {
      requestHeaders.set('Content-Type', 'application/json');
      body = JSON.stringify(data);
    }
    const response = await fetch(target, {
      method: method?.toUpperCase(),
      headers: requestHeaders,
      body,
      signal,
    });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const result = (await response.json()) as { code: number; data: T };
    if (result.code !== 0) throw new Error('API error ' + result.code);
    return result.data;
  };
}
