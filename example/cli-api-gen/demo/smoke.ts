import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { QueryClient } from '@tanstack/react-query';
import { apiUploadPostApi } from './generated/api/upload/post.ts';
import { apiUsersGetApi } from './generated/api/users/get.ts';
import { apiUsersPostApi } from './generated/api/users/post.ts';
import { createMockHandler } from './mock-server.ts';
import { createRequestFn } from './request.ts';

const server = createServer(createMockHandler());
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
assert(address && typeof address === 'object');
const url = 'http://127.0.0.1:' + address.port;
const requestFn = createRequestFn(url, 'demo-a');
const otherRequestFn = createRequestFn(url, 'demo-b');

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});
const otherClient = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});
try {
  assert.deepEqual(
    await apiUsersGetApi.request({ keyword: 'ali' }, { requestFn }),
    [{ id: 1, name: 'Alice' }],
  );
  const user = await apiUsersPostApi.request(
    { name: 'Charlie' },
    { requestFn },
  );
  assert.equal(user.name, 'Charlie');
  const body = new FormData();
  body.set('file', new Blob(['test']), 'demo.txt');
  assert((await apiUploadPostApi.request(body, { requestFn })).bytes > 4);
  await assert.rejects(
    () => apiUsersPostApi.request({ name: '' }, { requestFn }),
    /HTTP 400/,
  );
  await assert.rejects(
    () =>
      apiUsersGetApi.request(
        {},
        { requestFn: createRequestFn(url, 'invalid') },
      ),
    /HTTP 401/,
  );
  // In SSR, use request-local QueryClient and credentials instead of globals.
  const [first, second] = await Promise.all([
    apiUsersGetApi.fetchQuery({}, { queryClient, requestFn }),
    apiUsersGetApi.fetchQuery(
      {},
      { queryClient: otherClient, requestFn: otherRequestFn },
    ),
  ]);
  assert.equal(first[0].name, 'Alice');
  assert.equal(second[0].name, 'Bob');
  assert.deepEqual(apiUsersGetApi.getQueryData({}, { queryClient }), first);
  assert.deepEqual(
    apiUsersGetApi.getQueryData({}, { queryClient: otherClient }),
    second,
  );
  console.log(
    'Demo passed: generated GET/POST/Upload, auth, error handling and SSR cache isolation.',
  );
} finally {
  queryClient.clear();
  otherClient.clear();
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
}
