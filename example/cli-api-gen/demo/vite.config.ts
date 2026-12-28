import { defineConfig } from 'vite';
import { createMockHandler } from './mock-server';

export default defineConfig({
  server: { host: '127.0.0.1' },
  plugins: [
    {
      name: 'demo-api',
      configureServer(server) {
        server.middlewares.use(createMockHandler());
      },
    },
  ],
});
