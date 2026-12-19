import type { Context } from 'hono';
import { Hono } from 'hono';
import type { Db } from '../../lib/db.js';
import { validateRequest } from '../../lib/validator.js';
import { requireInTournament } from '../../lib/tournament-scope.js';
import { answerInTransaction, createIdempotencyMiddleware } from '../idempotency/service.js';
import { bracketSwapSchema, completeDivisionSchema, confirmBracketSchema, divisionParamSchema, forceCancelSchema, forceWalkoverSchema, qualifiersRuleSchema, tieDeciderSchema, unplayedMatchParamSchema } from './schemas.js';
import { MatchBusyError } from '../scoring/service.js';
import { chooseTieDecider, completeDivision, confirmBracket, drawSeedTies, drawStraightBracketOrder, swapStraightBracketSeeds, forceCancel, forceWalkover, getFinalPlacings, getBracketPreview, getGroupStage, getQualifiers, listUnplayedGroupMatches, setQualifiersRule } from './service.js';

/** The admin who made the request (the admin middleware sets the user); a fallback only without it (tests). */
function actorOf(c: Context): string {
  const user = c.get('user' as never) as { email?: string } | undefined;
  return user?.email || 'admin@tournaments.sk';
}

/**
 * Playoffs router, mounted only under `/api/admin` (app.ts), whose admin middleware guards every route
 * here, reads included. Answers carry names (admin only), never age, sex or contact details.
 */
export function createPlayoffsRoutes(db: Db) {
  const idempotency = createIdempotencyMiddleware(db);
  const app = new Hono();
  // ADM-011 item 4: under a tournament, a division of another tournament is 404, as an unknown one. It runs before
  // each route's idempotency middleware, so a refused request stores nothing.
  app.use('/:divisionId/*', requireInTournament(db, 'division', 'divisionId'));

  // BRK-002 AC1: qualifiers in seed order, cut line and open ties; provisional until the group stage ends.
  app.get('/:divisionId/qualifiers', validateRequest({ param: divisionParamSchema }), async (c) => {
    const result = await getQualifiers(db, c.req.param('divisionId') || '');
    c.header('Cache-Control', 'no-store');
    return c.json(result);
  });

  // BRK-002 AC1, PLT-001: how many advance (per group or a total for the division).
  app.put(
    '/:divisionId/qualifiers-rule',
    idempotency,
    validateRequest({ param: divisionParamSchema, body: qualifiersRuleSchema }),
    async (c) => {
      const input = qualifiersRuleSchema.parse(await c.req.json());
      const result = await setQualifiersRule(db, c.req.param('divisionId') || '', input, actorOf(c));
      c.header('Cache-Control', 'no-store');
      return c.json(result);
    },
  );

  // RUL-010 Default (seed order): record the draw for level players of different groups, once per tie. PLT-001 item 2
  // (#1193): seed-draw, tie-decider, bracket and bracket-draw create a draw or matches, so each stores its reply in its own transaction.
  app.post('/:divisionId/seed-draw', idempotency, validateRequest({ param: divisionParamSchema }), async (c) => {
    const divisionId = c.req.param('divisionId') || '';
    const out = await answerInTransaction(c, db, 200, (tx) => drawSeedTies(tx, divisionId, actorOf(c)), (r) => r);
    c.header('Cache-Control', 'no-store');
    return c.json(out.body, out.status);
  });

  // BRK-003 AC1, PLT-001: the admin's decider for a tie the criterion left level (play-in, mini round-robin or draw).
  app.post(
    '/:divisionId/tie-decider',
    idempotency,
    validateRequest({ param: divisionParamSchema, body: tieDeciderSchema }),
    async (c) => {
      const input = tieDeciderSchema.parse(await c.req.json());
      const divisionId = c.req.param('divisionId') || '';
      const out = await answerInTransaction(c, db, 200, (tx) => chooseTieDecider(tx, divisionId, input, actorOf(c)), (r) => r);
      c.header('Cache-Control', 'no-store');
      return c.json(out.body, out.status);
    },
  );

  // BRK-001 AC1: whether every group match is finished, so that the bracket preview can be opened.
  app.get('/:divisionId/group-stage', validateRequest({ param: divisionParamSchema }), async (c) => {
    const result = await getGroupStage(db, c.req.param('divisionId') || '');
    c.header('Cache-Control', 'no-store');
    return c.json(result);
  });

  // BRK-001 item 2: the division's unplayed group matches (scheduled, called or in play), each with its version.
  app.get('/:divisionId/unplayed-matches', validateRequest({ param: divisionParamSchema }), async (c) => {
    const result = await listUnplayedGroupMatches(db, c.req.param('divisionId') || '');
    c.header('Cache-Control', 'no-store');
    return c.json(result);
  });

  // BRK-001 item 2, PLT-001: record an unplayed group match as a walkover for side A or B (409 with the match's state on a
  // stale version or a match that has started; 503 SERVER_BUSY when the queue lock is not free in time). Answers with the
  // group stage after it, so the admin sees when the bracket preview opens (BRK-001 item 1).
  app.post(
    '/:divisionId/unplayed-matches/:matchId/walkover',
    idempotency,
    validateRequest({ param: unplayedMatchParamSchema, body: forceWalkoverSchema }),
    async (c) => {
      const input = forceWalkoverSchema.parse(await c.req.json());
      const divisionId = c.req.param('divisionId') || '';
      c.header('Cache-Control', 'no-store');
      try {
        const result = await forceWalkover(db, divisionId, c.req.param('matchId') || '', input, actorOf(c));
        if (!result.ok) return c.json(result.body, result.status);
        return c.json({ walkover: result.value, groupStage: await getGroupStage(db, divisionId) });
      } catch (err) {
        if (err instanceof MatchBusyError) c.header('Retry-After', '1');
        throw err;
      }
    },
  );

  // BRK-001 item 2, PLT-001: cancel an unplayed group match (same refusals as the walkover); answers with the group stage after it.
  app.post(
    '/:divisionId/unplayed-matches/:matchId/cancel',
    idempotency,
    validateRequest({ param: unplayedMatchParamSchema, body: forceCancelSchema }),
    async (c) => {
      const input = forceCancelSchema.parse(await c.req.json());
      const divisionId = c.req.param('divisionId') || '';
      c.header('Cache-Control', 'no-store');
      try {
        const result = await forceCancel(db, divisionId, c.req.param('matchId') || '', input, actorOf(c));
        if (!result.ok) return c.json(result.body, result.status);
        return c.json({ cancel: result.value, groupStage: await getGroupStage(db, divisionId) });
      } catch (err) {
        if (err instanceof MatchBusyError) c.header('Retry-After', '1');
        throw err;
      }
    },
  );

  // BRK-001 AC1 (blocker `group_stage_incomplete` before), BRK-004 AC1: the bracket in mode byes and play-in with the match counts per player; nothing is saved.
  app.get('/:divisionId/bracket-preview', validateRequest({ param: divisionParamSchema }), async (c) => {
    const result = await getBracketPreview(db, c.req.param('divisionId') || '');
    c.header('Cache-Control', 'no-store');
    return c.json(result);
  });

  // BRK-004 AC3, BRK-001 AC3, PLT-001: confirm the bracket in the chosen mode; creates its matches (201).
  app.post(
    '/:divisionId/bracket',
    idempotency,
    validateRequest({ param: divisionParamSchema, body: confirmBracketSchema }),
    async (c) => {
      const input = confirmBracketSchema.parse(await c.req.json());
      const divisionId = c.req.param('divisionId') || '';
      const out = await answerInTransaction(c, db, 201, (tx) => confirmBracket(tx, divisionId, input, actorOf(c)), (r) => r);
      c.header('Cache-Control', 'no-store');
      return c.json(out.body, out.status);
    },
  );

  // BRK-004 item 4 (#893), PLT-001: the random seed order of a division that goes straight to its bracket; re-runs until
  // the bracket is confirmed.
  app.post('/:divisionId/bracket-draw', idempotency, validateRequest({ param: divisionParamSchema }), async (c) => {
    const divisionId = c.req.param('divisionId') || '';
    const out = await answerInTransaction(c, db, 200, (tx) => drawStraightBracketOrder(tx, divisionId, actorOf(c)), (r) => r);
    c.header('Cache-Control', 'no-store');
    return c.json(out.body, out.status);
  });

  // BRK-004 items 5 and 6 (#893), PLT-001: swap the players of two seed positions of that drawn bracket, until a
  // bracket match is started or finished (409 MATCH_LOCKED).
  app.post(
    '/:divisionId/bracket-swap',
    idempotency,
    validateRequest({ param: divisionParamSchema, body: bracketSwapSchema }),
    async (c) => {
      const input = bracketSwapSchema.parse(await c.req.json());
      const result = await swapStraightBracketSeeds(db, c.req.param('divisionId') || '', input, actorOf(c));
      c.header('Cache-Control', 'no-store');
      return c.json(result);
    },
  );

  // BRK-006 AC1: the division's placings 1 to 4 once the final and the third-place match are decided.
  app.get('/:divisionId/placings', validateRequest({ param: divisionParamSchema }), async (c) => {
    const result = await getFinalPlacings(db, c.req.param('divisionId') || '');
    c.header('Cache-Control', 'no-store');
    return c.json(result);
  });

  // BRK-006 AC1, DIV-004, PLT-001: move the division to `completed` once its placings are fixed.
  app.post(
    '/:divisionId/complete',
    idempotency,
    validateRequest({ param: divisionParamSchema, body: completeDivisionSchema }),
    async (c) => {
      const input = completeDivisionSchema.parse(await c.req.json());
      const result = await completeDivision(db, c.req.param('divisionId') || '', input, actorOf(c));
      c.header('Cache-Control', 'no-store');
      return c.json(result);
    },
  );

  return app;
}
