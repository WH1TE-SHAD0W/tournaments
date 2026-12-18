import type { Context } from 'hono';
import { Hono } from 'hono';
import { z } from 'zod';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { validateRequest } from '../../lib/validator.js';
import { createIdempotencyMiddleware } from '../idempotency/service.js';
import { requireInTournament, routeTournamentId } from '../../lib/tournament-scope.js';
import { MatchBusyError } from '../scoring/lock-constants.js';
import { listOpenFlags, raiseFlagBodySchema, raiseFlag, resolveFlag } from './service.js';

const flagIdParamSchema = z.object({ id: z.string().uuid() });

async function readJson(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new AppError(400, ERROR_CODES.VALIDATION_ERROR);
  }
}

/** The signed-in admin's email, the audit actor (ADM-005). Missing: 401, as in the scoring admin routes. */
function adminEmailOf(c: Context): string {
  const email = (c.get('user' as never) as { email?: string } | undefined)?.email;
  if (!email) throw new AppError(401, ERROR_CODES.UNAUTHORIZED);
  return email;
}

/**
 * `POST /:id/flag` for the referee (SCO-010). Mounted by the scoring routes; the referee session is checked by
 * the router that mounts it (`createRefereeAuthRoutes`), this router has no auth of its own. The idempotency
 * middleware stores the answer (never the name). A lock not free in time: 503 with Retry-After, nothing written.
 */
export function createRefereeFlagRoutes(db: Db) {
  return new Hono().post('/:id/flag', createIdempotencyMiddleware(db), validateRequest({ body: raiseFlagBodySchema }), async (c) => {
    const input = raiseFlagBodySchema.parse(await readJson(c));
    c.header('Cache-Control', 'no-store');
    try {
      return c.json(await raiseFlag(db, c.req.param('id'), input), 201);
    } catch (err) {
      if (err instanceof MatchBusyError) c.header('Retry-After', '1');
      throw err;
    }
  });
}

/**
 * Admin flag routes (TAB-006 item 2). Mounted only under `/api/admin` (app.ts), whose admin middleware
 * guards every route; the resolve handler also refuses a request without a signed-in admin email.
 */
export function createIssueFlagAdminRoutes(db: Db) {
  const idempotency = createIdempotencyMiddleware(db);
  return new Hono()
    .get('/', async (c) => {
      c.header('Cache-Control', 'no-store');
      return c.json({ flags: await listOpenFlags(db, routeTournamentId(c)) });
    })
    .post('/:id/resolve', validateRequest({ param: flagIdParamSchema }), requireInTournament(db, 'flag', 'id'), idempotency, async (c) => {
      const email = adminEmailOf(c);
      const parsed = flagIdParamSchema.safeParse({ id: c.req.param('id') });
      if (!parsed.success) throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'id');
      c.header('Cache-Control', 'no-store');
      try {
        return c.json(await resolveFlag(db, parsed.data.id, email));
      } catch (err) {
        if (err instanceof MatchBusyError) c.header('Retry-After', '1');
        throw err;
      }
    });
}
