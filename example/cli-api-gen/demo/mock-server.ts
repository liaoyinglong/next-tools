import type { IncomingMessage, ServerResponse } from 'node:http';

/** A deliberately local fake backend. Tokens and user names are synthetic. */
export function createMockHandler() {
  const usersByToken = new Map<string, { id: number; name: string }[]>();
  return async (
    req: IncomingMessage,
    res: ServerResponse,
    next?: () => void,
  ) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (!url.pathname.startsWith('/api/')) {
      if (next) return next();
      res.writeHead(404).end();
      return;
    }
    const send = (status: number, data: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ code: status === 200 ? 0 : status, data }));
    };
    const token = req.headers.authorization?.replace(/^Bearer /, '');
    if (token !== 'demo-a' && token !== 'demo-b') {
      send(401, null);
      return;
    }
    let users = usersByToken.get(token);
    if (!users) {
      users = [{ id: 1, name: token === 'demo-a' ? 'Alice' : 'Bob' }];
      usersByToken.set(token, users);
    }
    if (url.pathname === '/api/users' && req.method === 'GET') {
      const keyword = (url.searchParams.get('keyword') ?? '').toLowerCase();
      send(
        200,
        users.filter((user) => user.name.toLowerCase().includes(keyword)),
      );
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      const buffer = Buffer.from(chunk);
      chunks.push(buffer);
      size += buffer.length;
      if (size > 1024 * 1024) {
        send(413, null);
        return;
      }
    }
    const body = Buffer.concat(chunks);
    if (url.pathname === '/api/users' && req.method === 'POST') {
      let name: unknown;
      try {
        name = JSON.parse(body.toString()).name;
      } catch {
        send(400, null);
        return;
      }
      if (typeof name !== 'string' || !name.trim()) {
        send(400, null);
        return;
      }
      const user = { id: users.length + 1, name: name.trim() };
      users.push(user);
      send(200, user);
      return;
    }
    if (
      url.pathname === '/api/upload' &&
      req.method === 'POST' &&
      req.headers['content-type']?.startsWith('multipart/form-data;')
    ) {
      send(200, { bytes: body.length });
      return;
    }
    send(404, null);
  };
}
