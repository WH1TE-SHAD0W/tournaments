import type { Context } from 'hono';
import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES, errorResponse } from '../../lib/errors.js';
import { validateRequest } from '../../lib/validator.js';
import { requireInTournament, tournamentOf } from '../../lib/tournament-scope.js';
import type { RefereeSessionData } from './auth.js';
import { createIdempotencyMiddleware, routeKey, type IdempotencyService } from '../idempotency/service.js';
import { createRefereeFlagRoutes } from '../issue-flags/routes.js';
import type { StoredReplyScope } from './match-version.js';
import { DEVICE_ID_HEADER, deviceIdSchema, adminTakeoverBodySchema, applyTap, applyTimeout, timeoutBodySchema, timeoutPlayerBodySchema, applyUndo, confirmSetBodySchema, confirmSetForMatch, finishMatch, finishMatchBodySchema, listRefereeMatches, MatchBusyError, recordWalkover, walkoverBodySchema, retireBodySchema, retireMatch, applyCard, cardBodySchema, cardRemoveBodySchema, correctMatch, correctionBodySchema, previewCorrection, previewAdminEdit, startMatch, startMatchBodySchema, takeOverMatch, takeOverMatchAsAdmin, adminEditBodySchema, editMatchAsAdmin, readMatchForEdit, takeoverBodySchema, tapBodySchema, undoBodySchema } from './service.js';

/**
 * Referee match routes (SCO-002, SCO-003, SCO-005, SCO-006). Mounted behind the referee PIN session middleware by
 * `createRefereeAuthRoutes`. The list is a read and needs no request id; every POST (start, tap, confirm set) carries one.
 */
export function createRefereeMatchRoutes(db: Db) {
  // One place for the request-id middleware on every POST. The routes that change a match (tap, timeout) store their
  // reply inside the mutation's own transaction through `storedReplyScope` (#362). The other POSTs still rely on the
  // middleware storing the reply after the response, until their handlers pass a scope the same way.
  const idempotent = createIdempotencyMiddleware(db);
  return new Hono()
    // Live data about who holds which lock must never come from a browser or proxy cache.
    .use('*', async (c, next) => {
      await next();
      c.header('Cache-Control', 'no-store');
    })
    // SCO-001 item 6 (#1029): a match of another tournament than the one the referee signed in to is `401`, so the
    // phone goes back to that tournament's PIN screen. An unknown match goes on to the handler's own 404.
    .use('/:id/*', async (c, next) => {
      const session = c.get('refereeSession' as never) as RefereeSessionData | undefined;
      if (session === undefined) return next();
      const owner = await tournamentOf(db, 'match', c.req.param('id'));
      if (owner !== null && owner !== session.tournament) return errorResponse(c, 401, ERROR_CODES.UNAUTHORIZED);
      return next();
    })
    .get('/', async (c) => {
      // The device id comes in a header (a GET has no body); it is only compared, never echoed.
      const raw = c.req.header(DEVICE_ID_HEADER);
      let deviceId: string | undefined;
      if (raw !== undefined) {
        const parsed = deviceIdSchema.safeParse(raw);
        if (!parsed.success) throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'deviceId');
        deviceId = parsed.data;
      }
      // Only the signed-in tournament's matches (SCO-001 item 6).
      const session = c.get('refereeSession' as never) as RefereeSessionData | undefined;
      return c.json(await listRefereeMatches(db, { deviceId, tournamentId: session?.tournament }));
    })
    // SCO-003: the referee session middleware (outer router) comes first, then idempotency (a replay skips
    // everything after it), then validation, then the guarded start.
    .post(
      '/:id/start',
      idempotent,
      validateRequest({ body: startMatchBodySchema }),
      async (c) => {
        const input = startMatchBodySchema.parse(await c.req.json());
        try {
          const result = await startMatch(db, c.req.param('id'), input);
          if (!result.ok) return c.json(result.body, result.status);
          return c.json(result.value, 200);
        } catch (err) {
          // Locks not free in time: nothing changed. The error handler answers 503 SERVER_BUSY. The idempotency
          // middleware stores only answers below 500, so this one is not kept and the phone retries with the same
          // request id.
          if (err instanceof MatchBusyError) c.header('Retry-After', '1');
          throw err;
        }
      },
    )
    // SCO-005 / LIV-003: one tap. Same order as the start: session, idempotency, validation, mutation.
    .post(
      '/:id/tap',
      idempotent,
      validateRequest({ body: tapBodySchema }),
      async (c) => {
        const input = tapBodySchema.parse(await c.req.json());
        try {
          const result = await applyTap(db, c.req.param('id'), input, { stored: storedReplyScope(c) });
          if (!result.ok) return c.json(result.body, result.status);
          return c.json(result.value, 200);
        } catch (err) {
          if (err instanceof MatchBusyError) c.header('Retry-After', '1');
          throw err;
        }
      },
    )
    // SCO-006 AC2: confirm a finished set. Same order and the same busy handling as the tap.
    .post(
      '/:id/confirm-set',
      idempotent,
      validateRequest({ body: confirmSetBodySchema }),
      async (c) => {
        const input = confirmSetBodySchema.parse(await c.req.json());
        try {
          const result = await confirmSetForMatch(db, c.req.param('id'), input);
          if (!result.ok) return c.json(result.body, result.status);
          return c.json({ confirm: result.value }, 200);
        } catch (err) {
          if (err instanceof MatchBusyError) c.header('Retry-After', '1');
          throw err;
        }
      },
    )
    // SCO-007 AC2, LIV-007 AC2: finish a match its confirmed sets have won. Same order and busy handling as the others.
    .post(
      '/:id/finish',
      idempotent,
      validateRequest({ body: finishMatchBodySchema }),
      async (c) => {
        const input = finishMatchBodySchema.parse(await c.req.json());
        try {
          const result = await finishMatch(db, c.req.param('id'), input);
          if (!result.ok) return c.json(result.body, result.status);
          return c.json({ finish: result.value }, 200);
        } catch (err) {
          if (err instanceof MatchBusyError) c.header('Retry-After', '1');
          throw err;
        }
      },
    )
    // SCO-010 item 1, RUL-014: a walkover for either player, on a match that has not started. Same order and busy handling as the others.
    .post(
      '/:id/walkover',
      idempotent,
      validateRequest({ body: walkoverBodySchema }),
      async (c) => {
        const input = walkoverBodySchema.parse(await c.req.json());
        try {
          const result = await recordWalkover(db, c.req.param('id'), input);
          if (!result.ok) return c.json(result.body, result.status);
          return c.json({ walkover: result.value }, 200);
        } catch (err) {
          if (err instanceof MatchBusyError) c.header('Retry-After', '1');
          throw err;
        }
      },
    )
    // SCO-010 item 2, RUL-014 AC2: a retirement mid-match, after the referee's confirmation (the phone's part). Same order and busy handling as the tap.
    .post(
      '/:id/retire',
      idempotent,
      validateRequest({ body: retireBodySchema }),
      async (c) => {
        const input = retireBodySchema.parse(await c.req.json());
        try {
          const result = await retireMatch(db, c.req.param('id'), input, { stored: storedReplyScope(c) });
          if (!result.ok) return c.json(result.body, result.status);
          return c.json(result.value, 200);
        } catch (err) {
          if (err instanceof MatchBusyError) c.header('Retry-After', '1');
          throw err;
        }
      },
    )
    // SCO-016: give a yellow or a red card (a red one ends the match). Same order and busy handling as the tap.
    .post(
      '/:id/card',
      idempotent,
      validateRequest({ body: cardBodySchema }),
      async (c) => {
        const input = cardBodySchema.parse(await c.req.json());
        try {
          const result = await applyCard(db, c.req.param('id'), 'give', input, { stored: storedReplyScope(c) });
          if (!result.ok) return c.json(result.body, result.status);
          return c.json(result.value, 200);
        } catch (err) {
          if (err instanceof MatchBusyError) c.header('Retry-After', '1');
          throw err;
        }
      },
    )
    // SCO-016: take back a yellow card. Same order and busy handling as the tap.
    .post(
      '/:id/card/remove',
      idempotent,
      validateRequest({ body: cardRemoveBodySchema }),
      async (c) => {
        const input = cardRemoveBodySchema.parse(await c.req.json());
        try {
          const result = await applyCard(db, c.req.param('id'), 'remove', input, { stored: storedReplyScope(c) });
          if (!result.ok) return c.json(result.body, result.status);
          return c.json(result.value, 200);
        } catch (err) {
          if (err instanceof MatchBusyError) c.header('Retry-After', '1');
          throw err;
        }
      },
    )
    // SCO-012 AC1, AC2: a referee corrects a completed match's sets while its stage is open. Same order and busy handling as the tap.
    .post(
      '/:id/correct',
      idempotent,
      validateRequest({ body: correctionBodySchema }),
      async (c) => {
        const input = correctionBodySchema.parse(await c.req.json());
        const result = await correctMatch(db, c.req.param('id'), input, { stored: storedReplyScope(c) });
        if (!result.ok) return c.json(result.body, result.status);
        return c.json(result.value, 200);
      },
    )
    // SCO-012 item 3 (#415): what a correction would change (standings, qualifiers, the bracket), before it is sent. Writes nothing.
    .post(
      '/:id/correct/preview',
      validateRequest({ body: correctionBodySchema }),
      async (c) => {
        const input = correctionBodySchema.parse(await c.req.json());
        try {
          const result = await previewCorrection(db, c.req.param('id'), input);
          if (!result.ok) return c.json(result.body, result.status);
          return c.json(result.value, 200);
        } catch (err) {
          if (err instanceof MatchBusyError) c.header('Retry-After', '1');
          throw err;
        }
      },
    )
    // SCO-009 AC2, AC3: start the one-minute timeout, or cancel it early. Same order and busy handling as the tap.
    .post(
      '/:id/timeout/start',
      idempotent,
      validateRequest({ body: timeoutPlayerBodySchema }),
      async (c) => {
        const input = timeoutPlayerBodySchema.parse(await c.req.json());
        try {
          const result = await applyTimeout(db, c.req.param('id'), 'start', input, { stored: storedReplyScope(c) });
          if (!result.ok) return c.json(result.body, result.status);
          return c.json(result.value, 200);
        } catch (err) {
          if (err instanceof MatchBusyError) c.header('Retry-After', '1');
          throw err;
        }
      },
    )
    .post(
      '/:id/timeout/cancel',
      idempotent,
      validateRequest({ body: timeoutBodySchema }),
      async (c) => {
        const input = timeoutBodySchema.parse(await c.req.json());
        try {
          const result = await applyTimeout(db, c.req.param('id'), 'cancel', input, { stored: storedReplyScope(c) });
          if (!result.ok) return c.json(result.body, result.status);
          return c.json(result.value, 200);
        } catch (err) {
          if (err instanceof MatchBusyError) c.header('Retry-After', '1');
          throw err;
        }
      },
    )
    // SCO-009 item 5: take back a mis-tapped timeout of one player. Same order and busy handling as the tap.
    .post(
      '/:id/timeout/remove',
      idempotent,
      validateRequest({ body: timeoutPlayerBodySchema }),
      async (c) => {
        const input = timeoutPlayerBodySchema.parse(await c.req.json());
        try {
          const result = await applyTimeout(db, c.req.param('id'), 'remove', input, { stored: storedReplyScope(c) });
          if (!result.ok) return c.json(result.body, result.status);
          return c.json(result.value, 200);
        } catch (err) {
          if (err instanceof MatchBusyError) c.header('Retry-After', '1');
          throw err;
        }
      },
    )
    // SCO-008 AC1, AC2: undo the last point, or reopen the last confirmed set. Same order and busy handling as the tap.
    .post(
      '/:id/undo',
      idempotent,
      validateRequest({ body: undoBodySchema }),
      async (c) => {
        const input = undoBodySchema.parse(await c.req.json());
        try {
          const result = await applyUndo(db, c.req.param('id'), input);
          if (!result.ok) return c.json(result.body, result.status);
          return c.json({ undo: result.value }, 200);
        } catch (err) {
          if (err instanceof MatchBusyError) c.header('Retry-After', '1');
          throw err;
        }
      },
    )
    // SCO-004 AC2, AC4: move the lock to this device after the confirmation screen. Same order as the others.
    .post(
      '/:id/takeover',
      idempotent,
      validateRequest({ body: takeoverBodySchema }),
      async (c) => {
        const input = takeoverBodySchema.parse(await c.req.json());
        try {
          const result = await takeOverMatch(db, c.req.param('id'), input);
          if (!result.ok) return c.json(result.body, result.status);
          return c.json({ takeover: result.value }, 200);
        } catch (err) {
          if (err instanceof MatchBusyError) c.header('Retry-After', '1');
          throw err;
        }
      },
    )
    // SCO-010: a referee flags an issue on a match (`POST /:id/flag`). The outer router (createRefereeAuthRoutes) checks the
    // referee session for this path; the flag router itself does not check it.
    .route('/', createRefereeFlagRoutes(db));
}

/**
 * Admin takeover router (SCO-004 AC3). It is meant to be mounted only under `/api/admin` (behind the admin middleware,
 * like `createTablesRoutes`); the handler also refuses a request without a signed-in admin, so a mount without the
 * admin middleware still fails closed. The admin's email is the audit actor (ADM-005).
 */
export function createAdminMatchRoutes(db: Db) {
  const idempotent = createIdempotencyMiddleware(db);
  // The admin check runs before the request id is looked up, so a stored reply never goes to someone not signed in.
  const requireAdmin = createMiddleware(async (c, next) => {
    adminEmailOf(c);
    await next();
  });
  return new Hono().post(
    '/:id/takeover',
    requireAdmin,
    // ADM-011 item 4: a match of another tournament is 404, as an unknown one.
    requireInTournament(db, 'match', 'id'),
    idempotent,
    validateRequest({ body: adminTakeoverBodySchema }),
    async (c) => {
      const email = adminEmailOf(c);
      const input = adminTakeoverBodySchema.parse(await c.req.json());
      try {
        const result = await takeOverMatchAsAdmin(db, c.req.param('id'), { ...input, email });
        if (!result.ok) return c.json(result.body, result.status);
        return c.json({ takeover: result.value }, 200);
      } catch (err) {
        if (err instanceof MatchBusyError) c.header('Retry-After', '1');
        throw err;
      }
    },
  )
  // ADM-006 (#427): one match as the admin's editor shows it (players, status, stored sets, version). Read only.
  .get('/:id', requireAdmin, requireInTournament(db, 'match', 'id'), async (c) => {
    const match = await readMatchForEdit(db, c.req.param('id'));
    if (!match) return errorResponse(c, 404, ERROR_CODES.NOT_FOUND);
    return c.json({ match }, 200);
  })
  // ADM-006 item 2 (#415): what an edit would change (standings, qualifiers, the bracket), before it is made. Writes nothing.
  .post(
    '/:id/edit/preview',
    requireAdmin,
    requireInTournament(db, 'match', 'id'),
    validateRequest({ body: adminEditBodySchema }),
    async (c) => {
      const input = adminEditBodySchema.parse(await c.req.json());
      try {
        const result = await previewAdminEdit(db, c.req.param('id'), input);
        if (!result.ok) return c.json(result.body, result.status);
        return c.json(result.value, 200);
      } catch (err) {
        if (err instanceof MatchBusyError) c.header('Retry-After', '1');
        throw err;
      }
    },
  )
  // ADM-006 items 1 and 3: the admin sets any match's result; audited, versioned, request id stored with the change.
  .post(
    '/:id/edit',
    requireAdmin,
    requireInTournament(db, 'match', 'id'),
    idempotent,
    validateRequest({ body: adminEditBodySchema }),
    async (c) => {
      const email = adminEmailOf(c);
      const input = adminEditBodySchema.parse(await c.req.json());
      try {
        const result = await editMatchAsAdmin(db, c.req.param('id'), input, email, { stored: storedReplyScope(c) });
        if (!result.ok) return c.json(result.body, result.status);
        return c.json(result.value, 200);
      } catch (err) {
        if (err instanceof MatchBusyError) c.header('Retry-After', '1');
        throw err;
      }
    },
  );
}

/**
 * The stored-reply scope of a route behind `createIdempotencyMiddleware`: the middleware has claimed the request id and
 * put its service and id on the context, so the mutation stores its reply in its own transaction (#362).
 */
function storedReplyScope(c: Context): StoredReplyScope {
  return {
    service: c.get('idempotencyService' as never) as IdempotencyService,
    requestId: c.get('requestId' as never) as string,
    route: routeKey(c.req.method, c.req.path),
  };
}

function adminEmailOf(c: Context): string {
  const email = (c.get('user' as never) as { email?: string } | undefined)?.email;
  if (!email) throw new AppError(401, ERROR_CODES.UNAUTHORIZED);
  return email;
}
