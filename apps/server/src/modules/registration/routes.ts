import type { Context } from 'hono';
import { Hono } from 'hono';
import { z } from 'zod';
import { getAdminPlayers, listDuplicatePairs, addPlayerByHand, registerPlayer, renewPersonalLink, scopeTournament, scopeTournamentId, showPersonalLink, type PersonalLinkAnswer, editPlayer, setArrived, setClubPlayer, setMemberState, withdrawPlayer, previewBulkImport, executeBulkImport, acceptPlayer } from './service.js';
import { validateRequest, validBody, validQuery } from '../../lib/validator.js';
import { addPlayerSchema, adminPlayersQuerySchema, arrivedSchema, clubPlayerSchema, deletePlayerSchema, editPlayerSchema, importPreviewSchema, memberStateSchema, mergePlayersSchema, playerIdParamSchema, removeEventDataSchema } from './validation.js';
import { detectionMarks } from '../detection/service.js';
import { getEventDataStatus, removeEventData } from './event-data.js';
import { deletePlayerData } from './delete.js';
import { mergePlayers, MergeRefusedError } from './merge.js';
import { answerInTransaction, createIdempotencyMiddleware, createReplayMiddleware, routeKey, type IdempotencyService } from '../idempotency/service.js';
import { ERROR_CODES, errorResponse, AppError } from '../../lib/errors.js';
import { MatchBusyError } from '../scoring/service.js';
import { isRegistrationOpen, getContactFields } from '../tournament/service.js';
import { registrationWindowOpen, contactFieldsOf } from './registration-key.js';
import { routeTournament, routeTournamentId, scopeConsoleToTournament, scopePublicToTournament } from '../../lib/tournament-scope.js';
import { publicNameOf } from './public-name.js';
import { verifyTurnstileToken } from './turnstile.js';
import { createRateLimitMiddleware } from '../rate-limit/service.js';
import { registrationRateLimitSchema, EnvValidationError } from '../../lib/env.js';
import type { Db } from '../../lib/db.js';

/** PRV-005 item 10: what is stored of an answer that holds a personal link made by the admin. */
const withoutToken = <T extends PersonalLinkAnswer>(answer: T): T => ({ ...answer, personalToken: null });

// REG-001 item 2 (#1226): there is no key. A `t` from a link printed before the change is accepted and ignored.
const publicCheckQuerySchema = z.object({
  t: z.string().max(200).optional(),
});

const publicRegisterBodySchema = addPlayerSchema.extend({
  t: z.string().max(200).optional(),
  cfTurnstileToken: z.string().min(1, 'Turnstile token is required'),
});

/**
 * The admin who made the request: the admin middleware puts the signed-in user on the context (REG-007 AC3, ADM-005:
 * the audit names the admin who acted). Falls back to the shared admin address only when the router is used without
 * that middleware (tests).
 */
function actorOf(c: Context): string {
  const user = c.get('user' as never) as { email?: string } | undefined;
  return user?.email || 'admin@tournaments.sk';
}

export function createRegistrationRoutes(db: Db) {
  const idempotency = createIdempotencyMiddleware(db);

  // ADM-011 items 3 and 4 (#1027): under `/t/:tournamentId/players` only the owner or a platform admin gets in,
  // and every service call below is scoped to that tournament (`routeTournamentId`).
  return new Hono()
    .use('*', scopeConsoleToTournament(db))
    .get('/', validateRequest({ query: adminPlayersQuerySchema }), async (c) => {
      const { status, divisionId, q, clubPlayer, state, arrived } = validQuery(c, adminPlayersQuerySchema);
      // ADM-019 item 1: `clubPlayer=true|false` filters on the mark; an empty value is no filter, as for the others.
      const playersList = await getAdminPlayers(
        db,
        {
          status,
          divisionId,
          q,
          ...(clubPlayer === 'true' || clubPlayer === 'false' ? { clubPlayer: clubPlayer === 'true' } : {}),
          ...(state ? { state } : {}),
          // ADM-003 item 6: the attendance filter, read the same way.
          ...(arrived === 'true' || arrived === 'false' ? { arrived: arrived === 'true' } : {}),
        },
        routeTournamentId(c),
      );
      // DET-007: the red flag and the column "Overenie SSTZ"; added here and not in `getAdminPlayers`, which other modules read too.
      const marks = await detectionMarks(db, await scopeTournament(db, routeTournamentId(c)));
      const unmarked = { flag: null, verification: 'unchecked' as const, confirmed: false }; // a deleted player's anonymous row
      return c.json({ players: playersList.map((player) => ({ ...player, detection: marks.get(player.id) ?? unmarked })) });
    })
    // PRV-003 item 1 (#438): whether removing age, sex, phone and email is offered, and how many players hold them.
    .get('/event-data', async (c) => {
      try {
        return c.json(await getEventDataStatus(db, routeTournamentId(c)));
      } catch (err) {
        if (err instanceof AppError) return errorResponse(c, err.status, err.code, err.field);
        // the app's error handler answers the rest: 503 when the database moved (PLT-017 item 2), else a reported 500
        throw err;
      }
    })
    // PRV-003 items 1 and 2: the removal itself, with a request id and `{ confirm: true }`; answers counts only.
    .post('/event-data/remove', idempotency, validateRequest({ body: removeEventDataSchema }), async (c) => {
      try {
        const result = await removeEventData(db, actorOf(c), {
          tournamentId: routeTournamentId(c),
          requestId: c.req.header('x-request-id') || c.req.query('requestId'),
          idempotency: { service: c.get('idempotencyService' as never) as IdempotencyService, route: routeKey(c.req.method, c.req.path) },
        });
        return c.json(result);
      } catch (err) {
        if (err instanceof AppError) return errorResponse(c, err.status, err.code, err.field);
        // the app's error handler answers the rest: 503 when the database moved (PLT-017 item 2), else a reported 500
        throw err;
      }
    })
    // REG-004 AC2: registered before '/:id' routes so 'duplicates' is never read as an id.
    .get('/duplicates', async (c) => {
      return c.json({ pairs: await listDuplicatePairs(db, routeTournamentId(c)) });
    })
    .post('/', idempotency, validateRequest({ body: addPlayerSchema }), async (c) => {
      try {
        const body = validBody(c, addPlayerSchema);
        const actorWho = actorOf(c);
        // PLT-001 item 2 (#758): the player and the stored reply commit together.
        // PRV-005 item 10: the stored reply leaves the link out, so a repeat never shows it again.
        c.header('Cache-Control', 'no-store');
        const out = await answerInTransaction(
          c,
          db,
          201,
          async (tx) => {
            const { player, personalToken } = await addPlayerByHand(tx, body, actorWho, false, routeTournamentId(c));
            const link: PersonalLinkAnswer = { personalToken, tournamentId: await scopeTournamentId(tx, routeTournamentId(c)) };
            return { player, ...link };
          },
          (result) => result,
          withoutToken,
        );
        return c.json(out.body, out.status);
      } catch (err) {
        // AC: REGISTRATION_FULL (409) and other AppErrors reach the admin with their status, code and field.
        if (err instanceof AppError) {
          return errorResponse(c, err.status, err.code, err.field);
        }
        // Anything else is unexpected: the shared handler answers 500 and reports it (#756).
        throw err;
      }
    })
    .patch('/:id', idempotency, validateRequest({ body: editPlayerSchema }), async (c) => {
      const playerId = c.req.param('id');
      try {
        // The parsed body: the schema turns a blank age, sex, phone or email into null (PRV-003).
        const body = validBody(c, editPlayerSchema);
        const actorWho = actorOf(c);
        const updated = await editPlayer(db, playerId, body, actorWho, routeTournamentId(c));
        if (!updated) {
          return errorResponse(c, 404, ERROR_CODES.NOT_FOUND);
        }
        return c.json({ player: updated });
      } catch (err) {
        if (err instanceof AppError) {
          return errorResponse(c, err.status, err.code, err.field);
        }
        // Anything else is unexpected: the shared handler answers 500 and reports it (#756).
        throw err;
      }
    })
    // ADM-018 (#1323): mark or unmark a club player; request id, audited without the name.
    .put('/:id/club-player', idempotency, validateRequest({ param: playerIdParamSchema, body: clubPlayerSchema }), async (c) => {
      try {
        const { clubPlayer } = validBody(c, clubPlayerSchema);
        const updated = await setClubPlayer(db, c.req.param('id'), clubPlayer, actorOf(c), routeTournamentId(c));
        if (!updated) return errorResponse(c, 404, ERROR_CODES.NOT_FOUND);
        return c.json({ player: updated });
      } catch (err) {
        if (err instanceof AppError) return errorResponse(c, err.status, err.code, err.field);
        throw err;
      }
    })
    // ADM-022 (#1669): Off, Klub or SSTZ; request id, audited without the name.
    .put('/:id/state', idempotency, validateRequest({ param: playerIdParamSchema, body: memberStateSchema }), async (c) => {
      try {
        const { state } = validBody(c, memberStateSchema);
        const updated = await setMemberState(db, c.req.param('id'), state, actorOf(c), routeTournamentId(c));
        if (!updated) return errorResponse(c, 404, ERROR_CODES.NOT_FOUND);
        return c.json({ player: updated });
      } catch (err) {
        if (err instanceof AppError) return errorResponse(c, err.status, err.code, err.field);
        throw err;
      }
    })
    // ADM-021 (#1477): the tick at the desk; request id, audited without the name.
    .put('/:id/arrived', idempotency, validateRequest({ param: playerIdParamSchema, body: arrivedSchema }), async (c) => {
      try {
        const { arrived } = validBody(c, arrivedSchema);
        const updated = await setArrived(db, c.req.param('id'), arrived, actorOf(c), routeTournamentId(c));
        if (!updated) return errorResponse(c, 404, ERROR_CODES.NOT_FOUND);
        return c.json({ player: updated });
      } catch (err) {
        if (err instanceof AppError) return errorResponse(c, err.status, err.code, err.field);
        throw err;
      }
    })
    // REG-007 items 13 to 15 (#1643), "Odkaz a QR": the current link, audited. A GET, so its answer is never a stored reply.
    .get('/:id/personal-link', validateRequest({ param: playerIdParamSchema }), async (c) => {
      try {
        c.header('Cache-Control', 'no-store');
        const link = await showPersonalLink(db, c.req.param('id'), actorOf(c), routeTournamentId(c));
        if (!link) return errorResponse(c, 404, ERROR_CODES.NOT_FOUND);
        return c.json(link);
      } catch (err) {
        if (err instanceof AppError) return errorResponse(c, err.status, err.code, err.field);
        throw err;
      }
    })
    // REG-007 items 9 to 11 (#1632), "Nový odkaz": a new personal link, the old one stops working. The raw token is in the
    // first answer only; the stored reply and the audit entry do not hold it (PRV-005 item 10).
    .post('/:id/personal-link', idempotency, validateRequest({ param: playerIdParamSchema }), async (c) => {
      try {
        c.header('Cache-Control', 'no-store');
        const out = await answerInTransaction(
          c,
          db,
          200,
          async (tx) => {
            const link = await renewPersonalLink(tx, c.req.param('id'), actorOf(c), routeTournamentId(c));
            if (!link) throw new AppError(404, ERROR_CODES.NOT_FOUND);
            return link;
          },
          (link) => link,
          withoutToken,
        );
        return c.json(out.body, out.status);
      } catch (err) {
        if (err instanceof AppError) return errorResponse(c, err.status, err.code, err.field);
        throw err;
      }
    })
    .post('/:id/withdraw', idempotency, validateRequest({ param: playerIdParamSchema }), async (c) => {
      const playerId = c.req.param('id');
      try {
        const actorWho = actorOf(c);
        const result = await withdrawPlayer(db, playerId, actorWho, routeTournamentId(c));
        if (!result) {
          return errorResponse(c, 404, ERROR_CODES.NOT_FOUND);
        }
        // DIV-009 AC2: the counts of what the withdrawal did to the player's matches (no names, no ids).
        return c.json({
          player: result.player,
          walkovers: result.walkovers,
          matchesInPlay: result.matchesInPlay,
          matchesWithoutOpponent: result.matchesWithoutOpponent,
          matchesInClosedDivision: result.matchesInClosedDivision,
        });
      } catch (err) {
        // Locks not free in time: nothing changed; the phone or the admin may retry with the same request id.
        if (err instanceof MatchBusyError) c.header('Retry-After', '1');
        if (err instanceof AppError) {
          return errorResponse(c, err.status, err.code, err.field);
        }
        // Anything else is unexpected: the shared handler answers 500 and reports it (#756).
        throw err;
      }
    })
    // REG-004 AC2: merge a duplicate into the kept player. Registered before the '/:id' routes.
    .post('/merge', idempotency, validateRequest({ body: mergePlayersSchema }), async (c) => {
      try {
        const body = validBody(c, mergePlayersSchema);
        const result = await mergePlayers(db, body.keepId, body.removeId, actorOf(c), {
          tournamentId: routeTournamentId(c),
          requestId: c.req.header('x-request-id') || c.req.query('requestId'),
          idempotency: { service: c.get('idempotencyService' as never) as IdempotencyService, route: routeKey(c.req.method, c.req.path) },
        });
        return c.json(result);
      } catch (err) {
        if (err instanceof MergeRefusedError) {
          return c.json({ code: err.code, reason: err.reason, matchIds: err.matchIds }, 409);
        }
        if (err instanceof AppError) {
          return errorResponse(c, err.status, err.code, err.field);
        }
        // Anything else is unexpected: the shared handler answers 500 and reports it (#756).
        throw err;
      }
    })
    // PRV-004 items 1 and 3: delete a player's data. Admin-only (mounted under /api/admin/players), with a request id
    // and the record's version; the answer holds no name and no personal data.
    .post('/:id/delete', idempotency, validateRequest({ param: playerIdParamSchema, body: deletePlayerSchema }), async (c) => {
      try {
        const body = validBody(c, deletePlayerSchema);
        const result = await deletePlayerData(db, c.req.param('id'), body.version, actorOf(c), {
          tournamentId: routeTournamentId(c),
          requestId: c.req.header('x-request-id') || c.req.query('requestId'),
          idempotency: { service: c.get('idempotencyService' as never) as IdempotencyService, route: routeKey(c.req.method, c.req.path) },
        });
        return c.json(result);
      } catch (err) {
        if (err instanceof AppError) {
          return errorResponse(c, err.status, err.code, err.field);
        }
        // Anything else is unexpected: the shared handler answers 500 and reports it (#756).
        throw err;
      }
    })
    .post('/:id/accept', idempotency, validateRequest({ param: playerIdParamSchema }), async (c) => {
      const playerId = c.req.param('id');
      try {
        const accepted = await acceptPlayer(db, playerId, actorOf(c), routeTournamentId(c));
        if (!accepted) {
          return errorResponse(c, 404, ERROR_CODES.NOT_FOUND);
        }
        return c.json({ player: accepted });
      } catch (err) {
        if (err instanceof AppError) {
          return errorResponse(c, err.status, err.code, err.field);
        }
        // Anything else is unexpected: the shared handler answers 500 and reports it (#756).
        throw err;
      }
    })
    // Preview saves nothing, so it carries no request id and is not idempotency-cached: the
    // middleware would persist the response (names and ages) in idempotency_requests.
    .post('/import/preview', validateRequest({ body: importPreviewSchema }), async (c) => {
      try {
        const body = validBody(c, importPreviewSchema);
        const rows = await previewBulkImport(db, body.content, { parentConfirmed: body.parentConfirmed === true, tournamentId: routeTournamentId(c) });
        return c.json({ rows });
      } catch (err) {
        if (err instanceof AppError) {
          return errorResponse(c, err.status, err.code, err.field);
        }
        // Anything else is unexpected: the shared handler answers 500 and reports it (#756).
        throw err;
      }
    })
    .post('/import/execute', idempotency, validateRequest({ body: importPreviewSchema }), async (c) => {
      try {
        const body = validBody(c, importPreviewSchema);
        const actorWho = actorOf(c);
        const requestId = c.req.header('x-request-id') || c.req.query('requestId');
        const result = await executeBulkImport(db, body.content, actorWho, {
          parentConfirmed: body.parentConfirmed === true,
          tournamentId: routeTournamentId(c),
          requestId,
          idempotency: { service: c.get('idempotencyService' as never) as IdempotencyService, route: routeKey(c.req.method, c.req.path) },
        });
        return c.json(result, 201);
      } catch (err) {
        if (err instanceof AppError) {
          return errorResponse(c, err.status, err.code, err.field);
        }
        // Anything else is unexpected: the shared handler answers 500 and reports it (#756).
        throw err;
      }
    });
}

/**
 * Only REGISTRATION_RATE_LIMIT is read here, with the same rules as in env.ts (empty is absent, so 600;
 * 0, text and decimals are refused). The router is built at start-up, but the whole environment is not
 * checked here: that is the start-up check's job.
 */
function registrationRateLimit(): number {
  const parsed = registrationRateLimitSchema.safeParse(process.env.REGISTRATION_RATE_LIMIT);
  if (!parsed.success) {
    throw new EnvValidationError([{ variable: 'REGISTRATION_RATE_LIMIT', code: parsed.error.issues[0]?.code ?? 'invalid' }]);
  }
  return parsed.data;
}

export function createPublicRegistrationRoutes(db: Db) {
  const idempotency = createIdempotencyMiddleware(db);
  // PLT-004 AC1: per address, REGISTRATION_RATE_LIMIT attempts (default 600) per 10 minutes. A repeated
  // request id is answered from its stored reply before the limiter, so a retry uses up nothing.
  const rateLimit = createRateLimitMiddleware(db, { max: registrationRateLimit(), windowMs: 10 * 60 * 1000 });
  const replayFirst = createReplayMiddleware(db);

  // REG-001 item 5, REG-003 item 5 (#1027): under `/api/public/t/:tournamentId/register` the window, the contact
  // fields and the new player all belong to that tournament. There is no key (#1226): the window is the only gate.
  // The old `/api/register` mount (no id) still acts on the current tournament until #1026 removes it.
  const windowOpen = async (c: Context) => {
    const tournament = routeTournament(c);
    if (!tournament) return isRegistrationOpen(db);
    return registrationWindowOpen(tournament);
  };
  const fieldsOf = async (c: Context) => {
    const tournament = routeTournament(c);
    return tournament ? contactFieldsOf(tournament) : getContactFields(db);
  };

  return new Hono()
    .use('*', scopePublicToTournament(db))
    .get('/', validateRequest({ query: publicCheckQuerySchema }), async (c) => {
      validQuery(c, publicCheckQuerySchema);
      const open = await windowOpen(c);
      // REG-002 AC1: the form learns which optional contact fields are on, only while the window is open.
      const fields = open ? await fieldsOf(c) : { phone: false, email: false };
      return c.json({ open, fields });
    })
    .post('/', replayFirst, rateLimit, idempotency, validateRequest({ body: publicRegisterBodySchema }), async (c) => {
      try {
        const parsedBody = validBody(c, publicRegisterBodySchema);
        const { t: _ignoredOldKey, cfTurnstileToken, ...playerData } = parsedBody;

        const remoteIp = c.req.header('x-forwarded-for') || c.req.header('cf-connecting-ip');
        const turnstileValid = await verifyTurnstileToken(cfTurnstileToken, remoteIp);
        if (!turnstileValid) {
          return errorResponse(c, 403, ERROR_CODES.TURNSTILE_FAILED);
        }

        if (!(await windowOpen(c))) {
          return errorResponse(c, 403, ERROR_CODES.REGISTRATION_CLOSED);
        }
        // REG-002 AC1: a contact field the admin has not enabled is refused with its name.
        const enabled = await fieldsOf(c);
        if (playerData.phone != null && !enabled.phone) {
          return errorResponse(c, 400, ERROR_CODES.VALIDATION_ERROR, 'phone');
        }
        if (playerData.email != null && !enabled.email) {
          return errorResponse(c, 400, ERROR_CODES.VALIDATION_ERROR, 'email');
        }
        const tournamentId = routeTournamentId(c);
        // PLT-001 item 2 (#758): the player and the stored reply commit together, so a server that stops
        // after the commit never registers the same request twice.
        const out = await answerInTransaction(c, db, 201, (tx) => registerPlayer(tx, playerData, tournamentId), (result) => {
          // REG-004: the duplicate flag is admin-only; never reveal it to the registrant.
          // REG-008 items 5 and 11: a public answer names the player by the public name only, with no sign of the choice.
          const { isDuplicate: _flag, showName, nickname, ...rest } = result.player;
          const publicPlayer = { ...rest, name: publicNameOf({ name: rest.name, showName, nickname }) };
          // REG-003 item 1: the personal link lives under this tournament (`/t/<id>/player?token=`).
          return { ...result, player: publicPlayer, ...(tournamentId ? { tournamentId } : {}) };
        });
        return c.json(out.body, out.status);
      } catch (err: unknown) {
        if (err instanceof AppError) {
          return errorResponse(c, err.status, err.code, err.field);
        }
        // Anything else is unexpected: the shared handler answers 500 and reports it (#756).
        throw err;
      }
    });
}
