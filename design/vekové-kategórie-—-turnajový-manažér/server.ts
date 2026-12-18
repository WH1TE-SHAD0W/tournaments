/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { getRequestListener, serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { app as honoApiApp } from './src/server/app';

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

async function startProductionServer() {
  const prodApp = new Hono();

  // Mount Hono API routes
  prodApp.route('/', honoApiApp);

  // Serve built Vite SPA static assets
  prodApp.use('/*', serveStatic({ root: './dist' }));

  // SPA fallback to dist/index.html for client-side routes
  const indexHtmlPath = path.resolve(process.cwd(), 'dist', 'index.html');
  prodApp.get('*', (c) => {
    if (fs.existsSync(indexHtmlPath)) {
      const html = fs.readFileSync(indexHtmlPath, 'utf-8');
      return c.html(html);
    }
    return c.text('Build not found. Run npm run build first.', 404);
  });

  serve(
    {
      fetch: prodApp.fetch,
      port: PORT,
      hostname: '0.0.0.0',
    },
    (info) => {
      console.log(`Hono production server running on http://0.0.0.0:${info.port}`);
    }
  );
}

async function startDevServer() {
  const { createServer: createViteServer } = await import('vite');
  const vite = await createViteServer({
    server: {
      middlewareMode: true,
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
    appType: 'spa',
  });

  const apiListener = getRequestListener(honoApiApp.fetch);

  const server = http.createServer((req, res) => {
    const urlPath = req.url ?? '/';
    if (urlPath === '/api' || urlPath.startsWith('/api/')) {
      apiListener(req, res);
      return;
    }
    vite.middlewares(req, res, () => {
      res.statusCode = 404;
      res.end('Not Found');
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Hono + Vite dev server running on http://0.0.0.0:${PORT}`);
  });
}

if (IS_PROD) {
  startProductionServer().catch((err) => {
    console.error('Failed to start Hono production server:', err);
    process.exit(1);
  });
} else {
  startDevServer().catch((err) => {
    console.error('Failed to start Hono dev server:', err);
    process.exit(1);
  });
}
