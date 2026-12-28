import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { ERROR_CODES, errorResponse, type ErrorHandlerOptions, type ErrorReporter, registerErrorHandlers } from './lib/errors.js';
import { createLogger, createLogReporter, type Logger, requestLogger } from './lib/logger.js';
import { securityHeaders } from './lib/security-headers.js';
import { staticCacheHeaders } from './lib/static-cache.js';
import { createConsoleSessionMiddleware, requirePlatformAdmin } from './lib/admin-middleware.js';
import { createTournamentRoutes } from './modules/tournament/routes.js';
import { createBuffetRoutes } from './modules/buffet/routes.js';
import { createConsolePlayRoutes } from './modules/public/console-reads.js';
import { createTournamentScopedRoutes } from './modules/tournament/scoped-routes.js';
import { createDivisionsRoutes } from './modules/divisions/routes.js';
import { createTablesRoutes } from './modules/tables/routes.js';
import { createAuditRoutes } from './modules/audit/routes.js';
import { createIssueFlagAdminRoutes } from './modules/issue-flags/routes.js';
import { createAdminExportRoutes } from './modules/admin/routes.js';
import { createExportsRoutes } from './modules/exports/routes.js';
import { createBlobStoreFromEnv, type BlobStore } from './lib/blob-store.js';
import { parseR2Env } from './lib/env.js';
import { createDiplomaAnalyzerFromEnv, parseGeminiEnv } from './modules/exports/diploma-templates/gemini-analyzer.js';
import type { DiplomaAnalyzer } from './modules/exports/diploma-templates/analyzer.js';
import { createPublicConfigRoutes } from './modules/config/routes.js';
import { createPlayoffsRoutes } from './modules/playoffs/routes.js';
import { createPublicRoutes } from './modules/public/routes.js';
import { createPlayerPageRoutes } from './modules/public/player-routes.js';
import { createTournamentsConsoleRoutes } from './modules/tournaments/routes.js';
import { createPublicTournamentsRoutes } from './modules/tournaments/public-routes.js';
import { createAuth, readAuthSettings, type AuthSettings } from './modules/auth/auth.js';
import { createAuthRoutes } from './modules/auth/routes.js';
import { createAccountRoutes } from './modules/auth/accounts-routes.js';
import { createDatabaseRoutes } from './modules/database/routes.js';
import { createRegistrationRoutes, createPublicRegistrationRoutes } from './modules/registration/routes.js';
import { createRefereeAuthRoutes } from './modules/scoring/auth.js';
import { createAdminMatchRoutes } from './modules/scoring/routes.js';
import { createPool, createDb, type Db } from './lib/db.js';
import { requireDatabaseUrl } from './lib/database-url.js';
import { createHealthRoutes } from './modules/health/routes.js';
import type { HealthListener } from './modules/health/service.js';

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
  /** Database instance override (for tests/DI). */
  db?: Db;
  /** The LISTEN connection whose state `/health` reports (PLT-005); without one `/health` answers 503. */
  listener?: HealthListener;
  /** Better Auth settings override (tests); defaults to the environment. */
  authSettings?: AuthSettings;
  /** Receives each unexpected error once (PLT-006 item 1); defaults to one redacted log line. */
  reportError?: ErrorReporter;
  /** Receives each failure because the database is away or too busy (PLT-006 item 5); it is always logged. */
  reportOutage?: ErrorReporter;
  /** The file store of uploaded diploma templates (ADM-017); defaults to R2 from `.env`, or memory outside production. */
  blobStore?: BlobStore | null;
  /** The analyser of uploaded diplomas (ADM-015); defaults to Gemini from `.env`, or the fake outside production. */
  diplomaAnalyzer?: DiplomaAnalyzer | null;
}

const DEFAULT_STATIC_DIR = fileURLToPath(new URL('../../web/dist', import.meta.url));

function isApiPath(path: string): boolean {
  return path === '/api' || path.startsWith('/api/');
}

let cachedDb: Db | undefined;

function getDefaultDb(): Db {
  if (!cachedDb) {
    const pool = createPool(requireDatabaseUrl());
    cachedDb = createDb(pool);
  }
  return cachedDb;
}

/**
 * Create the Hono application, mounting `/api/*` module routers and serving
 * the built SPA with an `index.html` history fallback when available.
 */
export function createApp(options: CreateAppOptions = {}) {
  const staticDir = options.staticDir ? resolve(options.staticDir) : DEFAULT_STATIC_DIR;
  const database = options.db ?? getDefaultDb();
  const nodeEnv = process.env.NODE_ENV === 'production' ? 'production' : process.env.NODE_ENV === 'test' ? 'test' : 'development';
  const blobStore = options.blobStore !== undefined ? options.blobStore : createBlobStoreFromEnv({ ...parseR2Env(), NODE_ENV: nodeEnv });
  const diplomaAnalyzer =
    options.diplomaAnalyzer !== undefined
      ? options.diplomaAnalyzer
      : createDiplomaAnalyzerFromEnv({ ...parseGeminiEnv(), NODE_ENV: nodeEnv });
  // One Better Auth on the app's own database instance (no second pool).
  const authSettings = options.authSettings ?? readAuthSettings();
  const authInstance = createAuth(database, authSettings);
  const errorLogger = options.logger ?? createLogger();
  // One report per unexpected error; a router with its own error handler gets the same options (#1542).
  const errors: ErrorHandlerOptions = {
    report: options.reportError ?? createLogReporter(errorLogger),
    reportOutage: options.reportOutage,
    logger: errorLogger,
  };
  const adminApi = new Hono()
    // ADM-001 item 2: a valid session for every console route, any role; each route checks the rest.
    .use('*', createConsoleSessionMiddleware(authInstance))
    .route('/accounts', createAccountRoutes(database))
    .route('/system', createDatabaseRoutes(database)) // ADM-023: platform admins only
    // ADM-011, ADM-012: the tournament list, create, archive and delete; each route checks its own access.
    .route('/tournaments', createTournamentsConsoleRoutes(database, { blobStore }))
    // ADM-011 items 3 and 4: every console route about one tournament, behind requireTournamentAccess (#1027, #1028 add theirs).
    .route('/t/:tournamentId', createTournamentScopedRoutes(database, { blobStore, diplomaAnalyzer, errors }))
    // Routes that still act on one fixed tournament: platform admins only until #1026 to #1028
    // move them under a tournament id with requireTournamentAccess (lib/tournament-access.ts).
    .use('*', requirePlatformAdmin(401))
    .route('/tournament', createTournamentRoutes(database, errors))
    .route('/players', createRegistrationRoutes(database))
    // The admin middleware above guards every route here (auth runs once); the router has no auth layer of its own.
    .route('/divisions', createDivisionsRoutes(database))
    .route('/tables', createTablesRoutes(database))
    .route('/flags', createIssueFlagAdminRoutes(database))
    .route('/playoffs', createPlayoffsRoutes(database))
    .route('/audit', createAuditRoutes(database))
    .route('/export', createAdminExportRoutes(database))
    .route('/export', createExportsRoutes(database, { store: blobStore }))
    .route('/matches', createAdminMatchRoutes(database))
    .route('/play', createConsolePlayRoutes(database))
    .all('*', (c) => errorResponse(c, 404, ERROR_CODES.NOT_FOUND));

  const api = new Hono()
    .route('/auth', createAuthRoutes(authInstance, database, { secret: authSettings.secret, appOrigin: authSettings.appOrigin, logger: options.logger, errors }))
    .route('/admin', adminApi)
    .route('/referee', createRefereeAuthRoutes(database))
    // BUF-002: the buffet PIN session of one tournament (`/api/buffet/t/<id>/…`).
    .route('/buffet', createBuffetRoutes(database, { errors }))
    .route('/register', createPublicRegistrationRoutes(database))
    // The two settings the browser needs at start (PLT-002 AC3): no login, no database, nothing else.
    .route('/config', createPublicConfigRoutes())
    // Public reads (PLT-002): no login, outside adminApi; each route carries its own public schema and no-store
    // (the sponsors may be cached, SPN-004).
    // DSH-009, DSH-010: the `/turnaje` list and one tournament's public header.
    .route('/public/tournaments', createPublicTournamentsRoutes(database))
    .route('/public', createPublicRoutes(database, { blobStore }))
    // REG-003 items 3-4 (DSH-006): the player's own page by personal link; the same public rules as /public.
    .route('/player', createPlayerPageRoutes(database))
    .all('*', (c) => errorResponse(c, 404, ERROR_CODES.NOT_FOUND));

  const app = new Hono()
    .use('*', requestLogger(options.logger))
    .use('*', securityHeaders())
    .all('/api', (c) => errorResponse(c, 404, ERROR_CODES.NOT_FOUND))
    .route('/api', api)
    // Real upgrades are answered by the live hub before Hono sees them; a plain request must not reach the SPA fallback.
    .all('/ws', (c) => errorResponse(c, 400, ERROR_CODES.BAD_REQUEST))
    .route('/health', createHealthRoutes(database, options.listener));

  if (existsSync(staticDir)) {
    const staticAssets = serveStatic({ root: staticDir });
    const spaIndex = serveStatic({ root: staticDir, path: 'index.html' });

    app.use('*', staticCacheHeaders(isApiPath));

    app.use('*', (c, next) => {
      if (isApiPath(c.req.path)) {
        return next();
      }
      return staticAssets(c, next);
    });

    // A missing hashed file must never answer with the page (a script address would get HTML).
    app.get('/assets/*', (c) => errorResponse(c, 404, ERROR_CODES.NOT_FOUND));

    app.get('*', (c, next) => {
      if (isApiPath(c.req.path) || !existsSync(join(staticDir, 'index.html'))) {
        return next();
      }
      return spaIndex(c, next);
    });
  }

  registerErrorHandlers(app, errors);

  return app;
}

export type AppType = ReturnType<typeof createApp>;
