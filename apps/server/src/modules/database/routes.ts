import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { requirePlatformAdmin, type ConsoleEnv } from '../../lib/admin-middleware.js';
import type { Db } from '../../lib/db.js';
import { ERROR_CODES, errorResponse } from '../../lib/errors.js';
import { createIdempotencyMiddleware, routeKey, type IdempotencyService } from '../idempotency/service.js';
import { createRateLimitMiddleware } from '../rate-limit/service.js';
import { exportDatabase, exportFileName, IMPORT_MAX_BYTES, importDatabase, readSystemStatus } from './service.js';

/** ADM-023 Default: per admin, 20 exports and 20 imports in 10 minutes. */
const MAX_PER_WINDOW = 20;
const FILE_TYPE = 'application/octet-stream';

/**
 * ADM-023: `/api/admin/system`, behind the console session. Platform admins only (`403` for an organiser, item 8).
 *
 * - `GET /` the recent exports and imports, how many matches are being played, and the size limit.
 * - `POST /export` a full copy of the database as a download. It changes no data, so a repeat makes a new copy; it needs
 *   a request id like every POST but its content is never stored as a reply (PRV-005 item 11).
 * - `POST /import` with the file as the whole body (`application/octet-stream`) replaces the database.
 *
 * Nothing here logs a file, its name or a part of it.
 */
export function createDatabaseRoutes(db: Db) {
  const limit = (name: string) =>
    createRateLimitMiddleware(db, { max: MAX_PER_WINDOW, keyGenerator: (c) => `database-${name}:${(c as Context<ConsoleEnv>).get('user').id}` });
  const requireRequestId: MiddlewareHandler = async (c, next) => {
    if (!c.req.header('x-request-id')?.trim()) return errorResponse(c, 400, ERROR_CODES.VALIDATION_ERROR);
    return next();
  };
  // Also refuses a form another site could post: this type is never sent across sites without asking us first.
  const requireFileType: MiddlewareHandler = async (c, next) => {
    if (c.req.header('content-type')?.split(';')[0]?.trim().toLowerCase() !== FILE_TYPE) {
      return errorResponse(c, 400, ERROR_CODES.VALIDATION_ERROR, 'file');
    }
    return next();
  };

  return new Hono<ConsoleEnv>()
    .use('*', requirePlatformAdmin(403))
    .use('*', async (c, next) => {
      await next();
      c.header('Cache-Control', 'no-store');
    })
    .get('/', async (c) => c.json(await readSystemStatus(db), 200))
    .post('/export', requireRequestId, limit('export'), async (c) => {
      const dump = await exportDatabase(db, c.get('user').email);
      return c.body(new Uint8Array(dump), 200, {
        'Content-Type': FILE_TYPE,
        'Content-Length': String(dump.length),
        'Content-Disposition': `attachment; filename="${exportFileName()}"`,
      });
    })
    .post(
      '/import',
      requireFileType,
      limit('import'),
      bodyLimit({ maxSize: IMPORT_MAX_BYTES, onError: (c) => errorResponse(c, 400, ERROR_CODES.BACKUP_TOO_LARGE, 'file') }),
      createIdempotencyMiddleware(db),
      async (c) => {
        const dump = Buffer.from(await c.req.arrayBuffer());
        const replies = c.get('idempotencyService' as never) as IdempotencyService;
        const requestId = c.get('requestId' as never) as string;
        const result = await importDatabase(db, {
          dump,
          who: c.get('user').email,
          sessionId: (c.get('session') as { id: string }).id,
          // The claim of this request went with the old tables: the answer is stored in the restored ones.
          finish: async (tx, answer) => {
            await replies.checkAndStore(requestId, routeKey(c.req.method, c.req.path), async () => ({ status: 200, body: answer }), tx);
          },
        });
        return c.json(result, 200);
      },
    );
}
