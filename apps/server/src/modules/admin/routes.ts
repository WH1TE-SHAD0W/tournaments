import { Hono } from 'hono';
import { exportFilename, exportMatchesCsv } from './service.js';
import type { Db } from '../../lib/db.js';
import { routeTournamentId } from '../../lib/tournament-scope.js';
import { defaultExportLanguage } from './service.js';

/** Read-only exports: not a mutation, so no request id and no audit entry (PLT-001 applies to mutations only). */
export function createAdminExportRoutes(db: Db) {
  return new Hono().get('/matches.csv', async (c) => {
    // An error goes on to the shared handler, which answers 500 and reports it (#756).
    const csv = await exportMatchesCsv(db, defaultExportLanguage, routeTournamentId(c));
    return c.body(csv, 200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${exportFilename()}"`,
      'Cache-Control': 'no-store',
    });
  });
}
