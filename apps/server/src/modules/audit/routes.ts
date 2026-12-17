import { Hono } from 'hono';
import { z } from 'zod';
import { listAuditEntries } from './service.js';
import { validateRequest } from '../../lib/validator.js';
import { ERROR_CODES, errorResponse } from '../../lib/errors.js';
import type { Db } from '../../lib/db.js';

export const auditListQuerySchema = z.object({
  matchId: z.string().uuid().optional(),
  playerId: z.string().uuid().optional(),
  kind: z.string().min(1).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export function createAuditRoutes(db: Db) {
  return new Hono().get('/', validateRequest({ query: auditListQuerySchema }), async (c) => {
    try {
      const query = auditListQuerySchema.parse(c.req.query());
      return c.json(await listAuditEntries(db, query));
    } catch {
      return errorResponse(c, 500, ERROR_CODES.INTERNAL_ERROR);
    }
  });
}
