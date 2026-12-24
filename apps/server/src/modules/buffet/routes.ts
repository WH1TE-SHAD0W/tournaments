import { Hono, type Context } from 'hono';
import type { Db } from '../../lib/db.js';
import { getRefereeCookieSecret } from '../../lib/env.js';
import { createDeviceLimiter, Gate } from '../../lib/device-limit.js';
import { ERROR_CODES, type ErrorHandlerOptions, errorResponse, registerErrorHandlers } from '../../lib/errors.js';
import { createLogger } from '../../lib/logger.js';
import { routeTournament, scopePublicToTournament, TOURNAMENT_PARAM } from '../../lib/tournament-scope.js';
import { validateRequest, validBody } from '../../lib/validator.js';
import { getClientIp } from '../rate-limit/service.js';
import { DEVICE_ID_HEADER, deviceIdSchema, replaceRefereeSession } from '../scoring/service.js';
import { answerInTransaction, createIdempotencyMiddleware } from '../idempotency/service.js';
import { verifyPinHash } from '../tournament/service.js';
import {
  BUFFET_SESSION_MS,
  buffetActor,
  clearBuffetSession,
  confirmRefreshment,
  getBuffetPlayer,
  listBuffetPlayers,
  undoRefreshment,
  createBuffetAuthMiddleware,
  setBuffetSession,
  type BuffetSessionData,
} from './service.js';
import { buffetPlayerParamSchema, buffetPlayersQuerySchema, buffetSigninSchema } from './validation.js';

/** The buffet PIN's own gate for queued checks, so guessing it never delays a referee or an admin sign-in. */
const buffetCheckGate = new Gate(2, 50);

/**
 * `/api/buffet/t/:tournamentId/…` (BUF-002 item 6). An unknown tournament is `404` before any PIN or cookie check.
 *
 * Sign-in (BUF-002 items 1 and 3): the PIN plus the server's typed name. Wrong PINs are counted per device in
 * Postgres exactly as the referee PIN's (SCO-001 items 3 and 5: 5 wrong tries in 10 minutes refuse that device with
 * `429`, the shared venue address is never locked), with counters of their own (scope `buffet`), so buffet tries never
 * count against referees. A tournament with no buffet PIN refuses every sign-in with `401` (BUF-001 item 6). A
 * successful sign-in replaces a referee session in this browser (BUF-011); a wrong PIN leaves every cookie as it was.
 */
export function createBuffetRoutes(db: Db, options: { slowDownMs?: number; errors?: ErrorHandlerOptions } = {}) {
  const limiter = createDeviceLimiter({
    db,
    scope: 'buffet',
    secret: getRefereeCookieSecret(),
    clientAddress: getClientIp,
    logger: createLogger(),
    max: 5,
    windowMs: 10 * 60 * 1000,
    deviceHeader: DEVICE_ID_HEADER,
    addressMax: 100,
    countAddressAlways: true,
    issueCookieOnFailure: true,
    checkGate: buffetCheckGate,
    slowDownMs: options.slowDownMs,
  });

  const idempotency = createIdempotencyMiddleware(db);
  /** The audit's "who" (BUF-002 item 4): the typed name and the device id, never the PIN. */
  const actorOf = (c: Context<{ Variables: { buffetSession: BuffetSessionData } }>) => {
    const device = deviceIdSchema.safeParse(c.req.header(DEVICE_ID_HEADER));
    return buffetActor(c.get('buffetSession').name, device.success ? device.data : null);
  };

  const protectedRoutes = new Hono<{ Variables: { buffetSession: BuffetSessionData } }>()
    .use('*', createBuffetAuthMiddleware())
    // The buffet page asks who is signed in: the tournament and the typed name, never the PIN or its version.
    .get('/session', (c) => {
      const session = c.get('buffetSession');
      return c.json({ tournament: session.tournament, name: session.name });
    })
    // BUF-004: the table, every listed player with all serving times, in Slovak order; `?q=` ignores diacritics.
    .get('/players', validateRequest({ query: buffetPlayersQuerySchema }), async (c) => {
      const { q } = buffetPlayersQuerySchema.parse(c.req.query());
      return c.json({ players: await listBuffetPlayers(db, routeTournament(c)!.id, q) });
    })
    // BUF-007 item 1: look up one player of this tournament (a search click or a scanned QR, BUF-009).
    .get('/players/:playerId', validateRequest({ param: buffetPlayerParamSchema }), async (c) => {
      const player = await getBuffetPlayer(db, routeTournament(c)!.id, c.req.param('playerId'));
      if (!player) return errorResponse(c, 404, ERROR_CODES.NOT_FOUND);
      return c.json({ player });
    })
    // BUF-005: confirm another serving; the request id makes a repeat answer the first result (ADR 0006).
    .post('/players/:playerId', validateRequest({ param: buffetPlayerParamSchema }), idempotency, async (c) => {
      const tournamentId = routeTournament(c)!.id;
      const who = actorOf(c);
      const out = await answerInTransaction(c, db, 200, (tx) => confirmRefreshment(tx, tournamentId, c.req.param('playerId'), who), (player) => ({ player }));
      return c.json(out.body, out.status);
    })
    // BUF-006: undo the latest serving (the page asks "are you sure" first); audited with the time it had been received.
    .delete('/players/:playerId', validateRequest({ param: buffetPlayerParamSchema }), idempotency, async (c) => {
      const tournamentId = routeTournament(c)!.id;
      const who = actorOf(c);
      const out = await answerInTransaction(c, db, 200, (tx) => undoRefreshment(tx, tournamentId, c.req.param('playerId'), who), (player) => ({ player }));
      return c.json(out.body, out.status);
    });

  const tournamentRoutes = new Hono()
    .post('/signin', validateRequest({ body: buffetSigninSchema }), async (c) => {
      const tournament = routeTournament(c)!;
      const body = validBody(c, buffetSigninSchema);
      const attempt = await limiter.begin(c, `buffet-pin:${tournament.id}:v${tournament.buffetPinVersion}`);
      if (attempt.busy) {
        c.header('Retry-After', String(attempt.busy.retryAfterSeconds));
        return c.json({ code: ERROR_CODES.SERVER_BUSY }, 503);
      }
      if (attempt.refused) {
        const seconds = String(attempt.refused.retryAfterSeconds);
        c.header('Retry-After', seconds);
        c.header('X-Retry-After', seconds);
        return c.json({ code: ERROR_CODES.RATE_LIMITED, retryAfter: attempt.refused.retryAfterSeconds }, 429);
      }

      let valid: boolean;
      try {
        valid = await verifyPinHash(tournament.buffetPinHash, body.pin);
      } catch (err) {
        attempt.release();
        throw err;
      }
      if (!valid) {
        return attempt.finish(errorResponse(c, 401, ERROR_CODES.UNAUTHORIZED));
      }

      // BUF-011 items 1 and 2: only now, with the PIN accepted, does this browser stop being a referee.
      replaceRefereeSession(c);
      setBuffetSession(c, {
        tournament: tournament.id,
        pinVersion: tournament.buffetPinVersion,
        name: body.name,
        exp: Date.now() + BUFFET_SESSION_MS,
      });
      return attempt.finish(c.json({ success: true, name: body.name }));
    })
    .post('/signout', (c) => {
      clearBuffetSession(c);
      return c.json({ success: true });
    })
    .route('/', protectedRoutes);

  const router = new Hono().route(
    `/t/:${TOURNAMENT_PARAM}`,
    new Hono().use('*', scopePublicToTournament(db)).route('/', tournamentRoutes),
  );
  // This router's own handler answers before the app's does, so it needs the app's reporter too (#1542).
  registerErrorHandlers(router, options.errors);
  return router;
}
