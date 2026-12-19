import { Hono } from 'hono';
import { z } from 'zod';
import { listAuditEntries } from './service.js';
import { validateRequest, validQuery } from '../../lib/validator.js';
import type { Db } from '../../lib/db.js';
import { routeTournamentId } from '../../lib/tournament-scope.js';

export const auditListQuerySchema = z.object({
  matchId: z.string().uuid().optional(),
  playerId: z.string().uuid().optional(),
  kind: z.string().min(1).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export function createAuditRoutes(db: Db) {
  return new Hono().get('/', validateRequest({ query: auditListQuerySchema }), async (c) => {
    // An error goes on to the shared handler, which answers 500 and reports it (#756).
    const query = validQuery(c, auditListQuerySchema);
    // ADM-011 item 5: under a tournament only its entries; the old mount (platform admins) reads them all.
    return c.json(await listAuditEntries(db, { ...query, tournamentId: routeTournamentId(c) }));
  });
}
