import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, type Plugin } from 'vite';

const TUNING_STUB_BODY = JSON.stringify({ tuning: {}, updatedAt: null });

function tuningApiStub(req: IncomingMessage, res: ServerResponse, next: () => void): void {
  if (req.method === 'GET') {
    const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (pathname === '/api/tuning') {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(TUNING_STUB_BODY);
      return;
    }
  }
  next();
}

const tuningApiStubPlugin: Plugin = {
  name: 'sap-tuning-api-stub',
  configureServer(server) {
    server.middlewares.use(tuningApiStub);
  },
  configurePreviewServer(server) {
    server.middlewares.use(tuningApiStub);
  },
};

export default defineConfig(({ command }) => ({
  base: './',
  define: {
    __VERCEL_PREVIEW_BUILD__: JSON.stringify(command === 'build' && process.env.VERCEL_ENV === 'preview'),
  },
  plugins: [tuningApiStubPlugin],
  build: {
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three')) {
            return 'three';
          }
          return undefined;
        },
      },
    },
  },
}));
