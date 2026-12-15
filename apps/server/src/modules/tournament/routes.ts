import type { Context, Next } from 'hono';
import { Hono } from 'hono';
import type { Db } from '../../lib/db.js';
import { getOrCreateTournament, updateTournamentDetails } from './service.js';
import { updateTournamentSchema } from './validation.js';
import { createIdempotencyMiddleware } from '../idempotency/service.js';
import { validateRequest } from '../../lib/validator.js';

export function createTournamentRoutes(db: Db, adminAuthMiddleware: (c: Context, next: Next) => Promise<Response | void>) {
  const idempotency = createIdempotencyMiddleware(db);
  const app = new Hono();

  // Public get tournament details
  app.get('/', async (c) => {
    const tournament = await getOrCreateTournament(db);
    return c.json({
      name: tournament.name,
      date: tournament.date,
      venue: tournament.venue,
      status: tournament.status,
      settings: JSON.parse(tournament.settings),
      registrationOpen: tournament.registrationKeyHash !== null,
    });
  });

  // Admin update tournament details (validated, idempotent, audited, admin auth)
  app.patch(
    '/',
    adminAuthMiddleware,
    idempotency,
    validateRequest({ body: updateTournamentSchema }),
    async (c) => {
      const contentType = c.req.header('content-type') || '';
      let input = {};
      if (contentType.includes('application/json')) {
        input = await c.req.json();
      }
      const updated = await updateTournamentDetails(db, input);
      const responseBody: Record<string, unknown> = {
        name: updated.name,
        date: updated.date,
        venue: updated.venue,
        status: updated.status,
        settings: JSON.parse(updated.settings),
        registrationOpen: updated.registrationKeyHash !== null,
      };
      if ('rawRegistrationKey' in updated && typeof updated.rawRegistrationKey === 'string' && updated.rawRegistrationKey) {
        responseBody.registrationKey = updated.rawRegistrationKey;
      }
      return c.json(responseBody);
    }
  );

  return app;
}
