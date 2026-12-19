import { Hono, type Context } from 'hono';
import { validateRequest } from '../../lib/validator.js';
import { exportDiplomasPdf, exportPlacingsCsv, exportResultsPdf, type ExportFile } from './service.js';
import { divisionExportParamSchema } from './validation.js';
import type { Db } from '../../lib/db.js';
import { requireInTournament } from '../../lib/tournament-scope.js';
import type { BlobStore } from '../../lib/blob-store.js';

function send(c: Context, file: ExportFile, contentType: string) {
  return c.body(file.body, 200, {
    'Content-Type': contentType,
    'Content-Disposition': `attachment; filename="${file.filename}"`,
    'Cache-Control': 'no-store',
  });
}

/**
 * Division exports (ADM-007, ADM-008), mounted under `/api/admin/export`: the admin middleware guards every route.
 * Read only: no request id and no audit entry (PLT-001 applies to mutations only). Errors go to the app's handler
 * as codes (404 unknown division, 409 `INVALID_STATE` before the placings are fixed).
 */
export function createExportsRoutes(db: Db, options: { store?: BlobStore | null } = {}) {
  const param = validateRequest({ param: divisionExportParamSchema });
  return new Hono()
    // ADM-011 item 4: under a tournament, a division of another tournament is 404, as an unknown one.
    .use('/divisions/:divisionId/*', requireInTournament(db, 'division', 'divisionId'))
    // ADM-007 items 1 and 3: the division's final placings as CSV.
    .get('/divisions/:divisionId/placings.csv', param, async (c) =>
      send(c, await exportPlacingsCsv(db, c.req.param('divisionId')), 'text/csv; charset=utf-8'))
    // ADM-007 items 2 and 3, I18N-004: the division's results as a PDF.
    .get('/divisions/:divisionId/results.pdf', param, async (c) =>
      send(c, await exportResultsPdf(db, c.req.param('divisionId')), 'application/pdf'))
    // ADM-008, ADM-016: the diplomas of the division's top three, one A4 page each, on the uploaded template if any.
    .get('/divisions/:divisionId/diplomas.pdf', param, async (c) =>
      send(c, await exportDiplomasPdf(db, c.req.param('divisionId'), undefined, { store: options.store }), 'application/pdf'));
}
