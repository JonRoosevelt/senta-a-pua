import { cpSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, normalizePath, type Plugin } from 'vite';
import { previewHosts } from './src/mission/previewMissions.ts';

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

const releaseAssets: Plugin = {
  name: 'sap-release-assets',
  apply: (_, { command, mode }) => command === 'build' && process.env.VERCEL_ENV !== 'preview'
    && (mode === 'production' || process.env.VERCEL_ENV === 'production'),
  config: () => ({ build: { copyPublicDir: false } }),
  configResolved({ mode, isProduction }) {
    if (mode !== 'production' || !isProduction) {
      throw new Error('Release builds require production mode and NODE_ENV=production');
    }
  },
  writeBundle({ dir }) {
    if (!dir) throw new Error('Missing release directory');
    const retired = new Set(readFileSync('retired-assets.txt', 'utf8').trim().split(/\r?\n/));
    cpSync('public', dir, {
      recursive: true,
      filter: path => !retired.has(normalizePath(relative('public', path))),
    });

    const path = join(dir, 'assets/manifest.json');
    const manifest = JSON.parse(readFileSync(path, 'utf8'));
    for (const [id, { url }] of Object.entries<{ url: string }>(manifest.assets)) {
      if (retired.has(url.replace(/^\.\//, ''))) delete manifest.assets[id];
    }
    for (const { url } of Object.values<{ url: string }>(manifest.assets)) {
      if (!statSync(join(dir, url)).isFile()) throw new Error(`Invalid asset URL: ${url}`);
    }
    writeFileSync(path, JSON.stringify(manifest, null, 2) + '\n');
  },
};

const provenance: Plugin = {
  name: 'sap-release-info',
  apply: 'build',
  generateBundle() {
    const { VERCEL_GIT_COMMIT_SHA: sha, VERCEL_GIT_COMMIT_REF: branch, VERCEL_ENV: environment } = process.env;
    if (!environment) return;
    if (!sha || !/^[a-f0-9]{40}$/.test(sha) || !branch) throw new Error('Missing Git release metadata');
    if (environment === 'production' && branch !== 'main') throw new Error('Production requires main');
    this.emitFile({ type: 'asset', fileName: 'release.json', source: JSON.stringify({ sha, branch, environment }) });
  },
};

export default defineConfig(({ command }) => ({
  base: './',
  define: {
    __VERCEL_PREVIEW_BUILD__: JSON.stringify(command === 'build' && process.env.VERCEL_ENV === 'preview'),
    __PREVIEW_HOSTS__: JSON.stringify(command === 'build' ? previewHosts(process.env) : []),
    __STAGING_BUILD__: JSON.stringify(process.env.VERCEL_GIT_COMMIT_REF === 'staging'),
  },
  plugins: [tuningApiStubPlugin, releaseAssets, provenance],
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
