import type { ErrorHandlerOptions } from '../../lib/errors.js';
import { Hono } from 'hono';
import type { Db } from '../../lib/db.js';
import { createDivisionsRoutes } from '../divisions/routes.js';
import { createRegistrationRoutes } from '../registration/routes.js';
import { requireTournamentAccess, type TournamentEnv } from '../../lib/tournament-access.js';
import { createTablesRoutes } from '../tables/routes.js';
import { createIssueFlagAdminRoutes } from '../issue-flags/routes.js';
import { createPlayoffsRoutes } from '../playoffs/routes.js';
import { createAuditRoutes } from '../audit/routes.js';
import { createAdminExportRoutes } from '../admin/routes.js';
import { createExportsRoutes } from '../exports/routes.js';
import { createAdminMatchRoutes } from '../scoring/routes.js';
import { createConsolePlayRoutes } from '../public/console-reads.js';
import { createDetectionRoutes } from '../detection/routes.js';
import { createSponsorsRoutes } from '../sponsors/routes.js';
import { createTournamentRoutes } from './routes.js';
import type { BlobStore } from '../../lib/blob-store.js';
import type { DiplomaAnalyzer } from '../exports/diploma-templates/analyzer.js';
import { createDiplomaTemplateRoutes } from '../exports/diploma-templates/routes.js';

/**
 * `/api/admin/t/:tournamentId/*`: the console routes about one tournament (ADM-011 items 3 and 4,
 * ADR 0016). `requireTournamentAccess` runs once for every route here, so the owner and any platform
 * admin pass, another organiser gets `403 FORBIDDEN` and an unknown id `404`; each handler reads the checked row with
 * `c.get('tournament')` and scopes every query by its id. The module routers are added here by the
 * issues that move them per tournament (#1027: players, divisions; #1028: tables, flags, playoffs,
 * audit, exports, matches; #1029: tournament settings and PIN); app.ts mounts this router once.
 */
export function createTournamentScopedRoutes(
  db: Db,
  options: { blobStore?: BlobStore | null; diplomaAnalyzer?: DiplomaAnalyzer | null; errors?: ErrorHandlerOptions } = {},
) {
  return (
    new Hono<TournamentEnv>()
      .use('*', requireTournamentAccess(db))
      .route('/players', createRegistrationRoutes(db))
      .route('/divisions', createDivisionsRoutes(db))
      // #1028: each router reads the route's tournament (lib/tournament-scope.ts) and answers 404 for a row of another.
      .route('/tables', createTablesRoutes(db))
      .route('/flags', createIssueFlagAdminRoutes(db))
      .route('/playoffs', createPlayoffsRoutes(db))
      .route('/audit', createAuditRoutes(db))
      .route('/export', createAdminExportRoutes(db))
      .route('/export', createExportsRoutes(db, { store: options.blobStore }))
      .route('/matches', createAdminMatchRoutes(db))
      // #1412: matches, standings and bracket with the real names and nicknames (REG-008 item 6).
      .route('/play', createConsolePlayRoutes(db))
      // ADM-015, ADM-017: the tournament's diploma template (upload, preview, save, delete).
      .route('/diploma-template', createDiplomaTemplateRoutes(db, { store: options.blobStore ?? null, analyzer: options.diplomaAnalyzer ?? null }))
      // SPN-002, SPN-003: the tournament's sponsors and their logos.
      .route('/sponsors', createSponsorsRoutes(db, { store: options.blobStore ?? null }))
      // DET-006, DET-011: the checks in the SSTZ register, for the organiser only (DET-009).
      .route('/detections', createDetectionRoutes(db))
      // #1029: the details, settings, registration window and referee PIN of this tournament (ADM-002, ADM-004).
      .route('/tournament', createTournamentRoutes(db, options.errors))
  );
}
