import { RequestBuilder, queryClient } from '@dune2/tools/rq';
import { QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { apiUploadPostApi } from './generated/api/upload/post';
import { apiUsersGetApi } from './generated/api/users/get';
import { apiUsersPostApi } from './generated/api/users/post';
import { createRequestFn } from './request';

RequestBuilder.setRequestFn(createRequestFn(location.origin, 'demo-a'));

function App() {
  const [keyword, setKeyword] = useState('');
  const [name, setName] = useState('');
  const users = apiUsersGetApi.useQuery({ keyword });
  const create = apiUsersPostApi.useMutation({
    onSuccess: () => apiUsersGetApi.invalidateQuery(),
  });
  const upload = apiUploadPostApi.useMutation();
  return (
    <main
      style={{
        fontFamily: 'system-ui',
        maxWidth: 560,
        margin: '48px auto',
        padding: '0 16px',
      }}
    >
      <h1>Next Tools API demo</h1>
      <p>
        Generated clients, authentication, queries and mutations against a local
        fake API.
      </p>
      <label>
        Filter users{' '}
        <input value={keyword} onChange={(e) => setKeyword(e.target.value)} />
      </label>
      {users.isPending && <p>Loading…</p>}
      {users.error && <p role='alert'>{users.error.message}</p>}
      <ul>
        {users.data?.map((user) => (
          <li key={user.id}>{user.name}</li>
        ))}
      </ul>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate({ name });
        }}
      >
        <label>
          Name <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <button disabled={create.isPending}>Create user</button>
      </form>
      {Boolean(create.error) && <p role='alert'>{String(create.error)}</p>}
      <h2>File upload</h2>
      <input
        type='file'
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          const body = new FormData();
          body.set('file', file);
          upload.mutate(body);
        }}
      />
      {upload.isPending && <p>Uploading…</p>}
      {upload.data && (
        <p>Received {upload.data.bytes} bytes (multipart request)</p>
      )}
      {Boolean(upload.error) && <p role='alert'>{String(upload.error)}</p>}
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <App />
  </QueryClientProvider>,
);
