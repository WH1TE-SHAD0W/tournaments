import type { Context } from 'hono';
import { Hono } from 'hono';
import type { Db } from '../../lib/db.js';
import {
  getOrCreateTournament,
  updateTournamentDetails,
  startTournament,
  completeTournament,
  StaleTournamentError,
  tournamentVersion,
  refereePinIsSet,
  revealRefereePin,
  revealSharedPin,
  buffetPinIsSet,
} from './service.js';
import type { tournaments } from './schema.js';
import { updateTournamentSchema } from './validation.js';
import { createIdempotencyMiddleware } from '../idempotency/service.js';
import { validateRequest } from '../../lib/validator.js';
import { ERROR_CODES, registerErrorHandlers } from '../../lib/errors.js';
import { routeTournament, routeTournamentId } from '../../lib/tournament-scope.js';

/** The admin who made the request (the admin middleware puts the signed-in user on the context). */
function actorOf(c: Context): string {
  const user = c.get('user' as never) as { email?: string } | undefined;
  return user?.email || 'admin@tournaments.sk';
}

/**
 * What the admin screens read: details, settings, the registration window's state, whether a referee PIN is set, and the `version` to send back.
 * Never a stored hash, a PIN, or the registration key.
 */
function view(row: typeof tournaments.$inferSelect) {
  return {
    /** #1030: the admin console builds the tournament's public, referee and registration addresses from it. */
    id: row.id,
    name: row.name,
    date: row.date,
    venue: row.venue,
    status: row.status,
    settings: JSON.parse(row.settings) as Record<string, unknown>,
    registrationOpen: row.registrationKeyHash !== null,
    /** ADM-004: yes or no only; the hash and the PIN version are never sent. */
    refereePinSet: refereePinIsSet(row),
    /** BUF-001: yes or no only, as for the referee PIN. */
    buffetPinSet: buffetPinIsSet(row),
    version: tournamentVersion(row),
  };
}

/**
 * Tournament router (ADM-002, ADM-004). It has NO admin check of its own: it must be mounted only under `adminApi`
 * (app.ts) or the tournament-scoped router (`/api/admin/t/:tournamentId/tournament`, which acts on the route's
 * tournament, #1029), which guard every route, reads included (the settings are not public: the public details are
 * `/api/public/tournament`).
 */
export function createTournamentRoutes(db: Db) {
  const idempotency = createIdempotencyMiddleware(db);

  const app = new Hono()
    // Admin read of the details and settings
    .get('/', async (c) => {
      // #1029: under `/api/admin/t/:tournamentId/tournament` the checked row of the route's tournament.
      return c.json(view(routeTournament(c) ?? (await getOrCreateTournament(db))));
    })

    // ADM-004 item 5: the current referee PIN, only on an explicit "Show PIN" (never part of the read above).
    // Same guard as every route here: the old mount is platform admins only, the scoped one the owner and platform admins.
    .get('/pin', async (c) => {
      const pin = await revealRefereePin(db, actorOf(c), routeTournamentId(c));
      c.header('Cache-Control', 'no-store');
      return c.json({ pin }, 200);
    })

    // BUF-001 item 2: the buffet PIN's "Show PIN", exactly as the referee PIN's above.
    .get('/buffet-pin', async (c) => {
      const pin = await revealSharedPin(db, 'buffet', actorOf(c), routeTournamentId(c));
      c.header('Cache-Control', 'no-store');
      return c.json({ pin }, 200);
    })

    // Admin update of the details, settings, registration window and referee PIN (validated, idempotent, audited)
    .patch('/', idempotency, validateRequest({ body: updateTournamentSchema }), async (c) => {
      // The validated body, not the raw one: only the listed keys, settings as an object.
      const input = updateTournamentSchema.parse(await c.req.json());
      try {
        const updated = await updateTournamentDetails(db, input, actorOf(c), routeTournamentId(c));
        const body = view(updated);
        // The key is shown once, to the admin who opened the window (REG-001); it is in no audit entry and not stored.
        if (typeof updated.rawRegistrationKey === 'string' && updated.rawRegistrationKey) {
          return c.json({ ...body, registrationKey: updated.rawRegistrationKey }, 200);
        }
        return c.json(body, 200);
      } catch (error) {
        if (error instanceof StaleTournamentError) {
          // PLT-001 AC3: a stale version gets 409 with the current state, so the screen can show it.
          return c.json({ code: ERROR_CODES.STALE_VERSION, current: view(error.current) }, 409);
        }
        throw error;
      }
    })

    // Start tournament (Draft -> Running)
    .post('/start', idempotency, async (c) => {
      const updated = await startTournament(db, actorOf(c), routeTournamentId(c));
      return c.json({ ...view(updated), changes: updated.changes });
    })

    // Complete tournament (Running -> Completed)
    .post('/complete', idempotency, async (c) => {
      const updated = await completeTournament(db, actorOf(c), routeTournamentId(c));
      return c.json({ ...view(updated), changes: updated.changes });
    });

  registerErrorHandlers(app);
  return app;
}
