import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { ERROR_CODES, errorResponse, registerErrorHandlers } from './lib/errors.js';
import { type Logger, requestLogger } from './lib/logger.js';
import { securityHeaders } from './lib/security-headers.js';
import { adminAuthMiddleware } from './lib/admin-middleware.js';
import { registrationRoutes } from './modules/registration/routes.js';

export {
  ERROR_CODES,
  type ErrorCode,
  type ErrorHttpStatus,
  type ErrorResponse,
} from './lib/errors.js';

export interface CreateAppOptions {
  /** Override the built SPA directory (defaults to `apps/web/dist`). */
  staticDir?: string;
  /** Override the request logger (defaults to structured stdout JSON logger). */
  logger?: Logger;
}

const DEFAULT_STATIC_DIR = fileURLToPath(new URL('../../web/dist', import.meta.url));

function isApiPath(path: string): boolean {
  return path === '/api' || path.startsWith('/api/');
}

/**
 * Create the Hono application, mounting `/api/*` module routers and serving
 * the built SPA with an `index.html` history fallback when available.
 */
export function createApp(options: CreateAppOptions = {}) {
  const staticDir = options.staticDir ? resolve(options.staticDir) : DEFAULT_STATIC_DIR;

  const adminApi = new Hono()
    .use('*', adminAuthMiddleware)
    .route('/players', registrationRoutes)
    .all('*', (c) => errorResponse(c, 404, ERROR_CODES.NOT_FOUND));

  const api = new Hono()
    // Module routers mount here as modules land (ADR 0011), e.g.:
    // .route("/public", publicRoutes)
    // .route("/register", registrationRoutes)
    // .route("/referee", scoringRoutes)
    // .route("/admin", adminRoutes)
    .route('/admin', adminApi)
    .all('*', (c) => errorResponse(c, 404, ERROR_CODES.NOT_FOUND));

  const app = new Hono()
    .use('*', requestLogger(options.logger))
    .use('*', securityHeaders())
    .all('/api', (c) => errorResponse(c, 404, ERROR_CODES.NOT_FOUND))
    .route('/api', api);

  if (existsSync(staticDir)) {
    const staticAssets = serveStatic({ root: staticDir });
    const spaIndex = serveStatic({ root: staticDir, path: 'index.html' });

    app.use('*', (c, next) => {
      if (isApiPath(c.req.path)) {
        return next();
      }
      return staticAssets(c, next);
    });

    app.get('*', (c, next) => {
      if (isApiPath(c.req.path) || !existsSync(join(staticDir, 'index.html'))) {
        return next();
      }
      return spaIndex(c, next);
    });
  }

  registerErrorHandlers(app);

  return app;
}

export type AppType = ReturnType<typeof createApp>;
