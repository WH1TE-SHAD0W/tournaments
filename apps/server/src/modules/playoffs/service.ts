import { randomInt, randomUUID } from 'node:crypto';
import { and, count, eq, ne, sql } from 'drizzle-orm';
import { MAX_SEED, drawTie, miniRoundRobinMatches, playInMatch, type OpenTie } from '@tournaments/rules';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { auditService } from '../audit/service.js';
import { divisions } from '../divisions/schema.js';
import { groups, groupMemberships } from '../divisions/group-schema.js';
import { emitBracketChanged, emitStandingsChanged } from '../live/service.js';
import { players } from '../registration/schema.js';
import { games, matches } from '../scoring/schema.js';
import { getStandingsSettings } from '../tournament/service.js';
import { computeQualifiers, type ComputeInput, type PendingDraw, type QualifiersView } from './compute.js';
import { readStoredDraws, serializeDraws, tieKey } from './drawStore.js';
import type { QualifiersRuleInput, StoredDraw, TieDeciderInput } from './schemas.js';

const DEFAULT_ACTOR = 'admin@tournaments.sk';

/**
 * The playoff has begun: the stage says so, or a playoff match exists. With `anyDecider` (the rule) a
 * decider match counts too: changing how many advance would orphan it. The seed draw does not need that:
 * a division can hold a decider match for a tie for the last spot and still have a seed tie to draw.
 */
async function playoffBegun(db: Db, division: { id: string; stage: string }, anyDecider: boolean): Promise<boolean> {
  if (division.stage === 'playoffs' || division.stage === 'completed') return true;
  const [row] = await db
    .select({ id: matches.id })
    .from(matches)
    .where(and(eq(matches.divisionId, division.id), anyDecider ? ne(matches.stage, 'group') : eq(matches.stage, 'playoff')))
    .limit(1);
  return !!row;
}

/**
 * Reads a division's group stage in a fixed number of queries (six, whatever the number of groups,
 * players and matches) and hands it to the pure computation. A division that does not exist is a 404.
 */
async function load(db: Db, divisionId: string): Promise<{ input: ComputeInput; tournamentId: string }> {
  const [division] = await db.select().from(divisions).where(eq(divisions.id, divisionId)).limit(1);
  if (!division) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  const settings = await getStandingsSettings(db);
  const groupRows = await db
    .select({ id: groups.id, name: groups.name, locked: groups.locked })
    .from(groups)
    .where(eq(groups.divisionId, divisionId));
  const members = await db
    .select({ groupId: groupMemberships.groupId, playerId: players.id, name: players.name, status: players.status })
    .from(groupMemberships)
    .innerJoin(groups, eq(groupMemberships.groupId, groups.id))
    .innerJoin(players, eq(groupMemberships.playerId, players.id))
    .where(eq(groups.divisionId, divisionId));
  const matchRows = await db
    .select({
      id: matches.id, groupId: matches.groupId, status: matches.status, bestOf: matches.bestOf,
      playerAId: matches.playerAId, playerBId: matches.playerBId, winnerId: matches.winnerId,
    })
    .from(matches)
    .where(and(eq(matches.divisionId, divisionId), eq(matches.stage, 'group')));
  const deciderRows = await db
    .select({
      id: matches.id, groupId: matches.groupId, status: matches.status, bestOf: matches.bestOf,
      playerAId: matches.playerAId, playerBId: matches.playerBId, winnerId: matches.winnerId,
    })
    .from(matches)
    .where(and(eq(matches.divisionId, divisionId), eq(matches.stage, 'decider')));
  const gameRows = await db
    .select({ matchId: games.matchId, index: games.index, pointsA: games.pointsA, pointsB: games.pointsB })
    .from(games)
    .innerJoin(matches, eq(games.matchId, matches.id))
    .where(eq(matches.divisionId, divisionId));
  return {
    tournamentId: division.tournamentId,
    input: {
      division: {
        id: division.id, name: division.name, stage: division.stage, qualifiersMode: division.qualifiersMode,
        qualifiersCount: division.qualifiersCount, tieDecider: division.tieDecider, tieDraw: division.tieDraw,
      },
      groups: groupRows, members, matches: matchRows, deciderMatches: deciderRows, games: gameRows, settings,
    },
  };
}

/**
 * The division lock of divisions/service.ts `lockDivisions` (same advisory key, so a draw here and a group change
 * there never interleave). Copied rather than imported: that module is not this one's to change.
 */
async function lockDivisions(tx: Db, divisionIds: ReadonlyArray<string | null | undefined>): Promise<void> {
  const ids = [...new Set(divisionIds.filter((id): id is string => !!id))].sort();
  for (const id of ids) {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`division-groups:${id}`}))`);
  }
}

/**
 * BRK-002 AC1: the division's qualifiers in seed order, the cut line and every tie that needs a decision.
 * Read only. While a group match is unfinished the answer is marked `provisional`, never final.
 */
export async function getQualifiers(db: Db, divisionId: string): Promise<QualifiersView> {
  const { input } = await load(db, divisionId);
  return computeQualifiers(input).view;
}

/**
 * BRK-002 AC1, PLT-001: how many advance, per group or as a total for the division. Refuses a count that
 * cannot work (more than the largest group, or than the division's active players) and any change once the
 * playoff has begun. Lock order: the division lock first, then reads.
 */
export async function setQualifiersRule(
  db: Db,
  divisionId: string,
  input: QualifiersRuleInput,
  actor: string = DEFAULT_ACTOR,
): Promise<{ divisionId: string; mode: 'per_group' | 'total'; count: number }> {
  return db.transaction(async (tx) => {
    const t = tx as unknown as Db;
    await lockDivisions(t, [divisionId]); // the division lock first (see lockDivisions), then the reads
    const [division] = await t.select().from(divisions).where(eq(divisions.id, divisionId)).limit(1);
    if (!division) throw new AppError(404, ERROR_CODES.NOT_FOUND);
    if (await playoffBegun(t, division, true)) throw new AppError(409, ERROR_CODES.INVALID_STATE, 'stage');

    const [active] = await t
      .select({ n: count() })
      .from(players)
      .where(and(eq(players.divisionId, divisionId), eq(players.status, 'active')));
    const sizes = await t
      .select({ groupId: groupMemberships.groupId, n: count() })
      .from(groupMemberships)
      .innerJoin(groups, eq(groupMemberships.groupId, groups.id))
      .innerJoin(players, eq(groupMemberships.playerId, players.id))
      .where(and(eq(groups.divisionId, divisionId), eq(players.status, 'active')))
      .groupBy(groupMemberships.groupId);
    const activePlayers = active?.n ?? 0;
    const largestGroup = sizes.reduce((m, s) => Math.max(m, s.n), 0);
    const limit = input.mode === 'per_group' && largestGroup > 0 ? largestGroup : activePlayers;
    if (input.count > limit) throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'count');

    await t.update(divisions).set({ qualifiersMode: input.mode, qualifiersCount: input.count }).where(eq(divisions.id, divisionId));
    await auditService.record(t, {
      who: actor,
      what: 'division.qualifiers',
      before: { divisionId, mode: division.qualifiersMode, count: division.qualifiersCount },
      after: { divisionId, mode: input.mode, count: input.count },
    });
    await emitStandingsChanged(t, { tournamentId: division.tournamentId });
    return { divisionId, mode: input.mode, count: input.count };
  });
}

/** BRK-003 AC2: the matches of a decider, as pure data for the scheduler (no id yet). */
interface NewDeciderMatch {
  player1Id: string;
  player2Id: string;
  round: number;
}

/**
 * BRK-003 AC1-AC3, PLT-001: the admin chooses the decider for the spot a tie still holds, once the criterion
 * has not broken it (RUL-010 item 1). A play-in or a mini round-robin creates its matches (stage `decider`,
 * no group, dealt into the table queues like any match; #398 does not deal them yet, see the PR); a draw is
 * made now with a server seed, stored in `divisions.tie_draw` and audited with the players. Refused (409)
 * while another decider is waiting for its matches, and when no spot is open. Lock order: the division lock first.
 */
export async function chooseTieDecider(
  db: Db,
  divisionId: string,
  input: TieDeciderInput,
  actor: string = DEFAULT_ACTOR,
): Promise<{ divisionId: string; decider: TieDeciderInput['decider']; matchIds: string[]; seed: number | null; chosen: string[] | null }> {
  return db.transaction(async (tx) => {
    const t = tx as unknown as Db;
    await lockDivisions(t, [divisionId]); // the division lock first (see lockDivisions), then the reads
    const { input: state, tournamentId } = await load(t, divisionId);
    const view = computeQualifiers(state).view;
    const last = view.lastSpotTie;
    const stillTied = last?.criterion?.stillTied;
    // A decider is for a tie the criterion left level; a waiting decider keeps its matches until they are played.
    if (view.status !== 'ties_to_settle' || !last || !stillTied || stillTied.players.length !== last.players.length) {
      throw new AppError(409, ERROR_CODES.INVALID_STATE, 'no_open_tie');
    }
    if (last.decider && last.decider.status !== 'still_tied') throw new AppError(409, ERROR_CODES.INVALID_STATE, 'decider_waiting');

    const open: OpenTie = {
      players: stillTied.players.map((p) => ({ playerId: p.playerId, groupId: p.groupId })),
      spots: stillTied.spots,
      position: last.position,
    };
    const key = tieKey(last.position, open.players);
    const before = readStoredDraws(state.division.tieDraw);
    // What cannot be read is never overwritten: refuse instead.
    if (!before.ok) throw new AppError(409, ERROR_CODES.INVALID_STATE, 'tieDraw');

    let matchIds: string[] = [];
    let entry: StoredDraw;
    let seed: number | null = null;
    let chosen: string[] | null = null;
    if (input.decider === 'draw') {
      seed = randomInt(0, MAX_SEED + 1);
      const drawn = drawTie(open, seed);
      if (!drawn.ok) throw new AppError(409, ERROR_CODES.INVALID_STATE, drawn.reason);
      chosen = [...drawn.draw.chosen];
      entry = { kind: 'tie_decider', key, position: last.position, players: [...open.players], decider: 'draw', seed, chosen, spots: open.spots };
    } else {
      const planned: NewDeciderMatch[] = [];
      if (input.decider === 'play_in') {
        const play = playInMatch(open);
        if (!play.ok) throw new AppError(409, ERROR_CODES.INVALID_STATE, play.reason);
        planned.push({ player1Id: play.match.player1Id, player2Id: play.match.player2Id, round: 1 });
      } else {
        const mini = miniRoundRobinMatches(open);
        if (!mini.ok) throw new AppError(409, ERROR_CODES.INVALID_STATE, mini.reason);
        for (const m of mini.matches) planned.push({ player1Id: m.player1Id, player2Id: m.player2Id, round: m.round });
      }
      matchIds = planned.map(() => randomUUID());
      await t.insert(matches).values(
        planned.map((m, i) => ({
          id: matchIds[i]!, divisionId, groupId: null, stage: 'decider' as const, round: m.round,
          playerAId: m.player1Id, playerBId: m.player2Id, status: 'scheduled' as const, bestOf: 3,
        })),
      );
      entry = { kind: 'tie_decider', key, position: last.position, players: [...open.players], decider: input.decider, matchIds, chosen: [], spots: open.spots };
    }

    const after = [...before.draws.filter((d) => !(d.kind === 'tie_decider' && d.key === key)), entry];
    await t.update(divisions).set({ tieDraw: serializeDraws(before, after) }).where(eq(divisions.id, divisionId));
    for (const p of open.players) {
      // One entry per player of the tie, so that the audit filter by player (ADM-005) finds the decider.
      await auditService.record(t, {
        who: actor,
        what: 'playoffs.tie_decider',
        before: null,
        after: { divisionId, position: last.position, decider: input.decider, spots: open.spots, matchIds, seed, chosen },
        playerId: p.playerId,
      });
    }
    await emitBracketChanged(t, { tournamentId });
    return { divisionId, decider: input.decider, matchIds, seed, chosen };
  });
}

/** One draw of a level rank: a seed from the server, the rules' result, ready to store. */
function makeDraw(p: PendingDraw): StoredDraw {
  const seed = randomInt(0, MAX_SEED + 1);
  const result = drawTie({ players: p.players, spots: p.players.length, position: p.position }, seed);
  if (!result.ok) throw new AppError(500, ERROR_CODES.INTERNAL_ERROR);
  return {
    kind: 'seed_order',
    key: tieKey(p.position, p.players),
    position: p.position,
    players: p.players.map((x) => ({ playerId: x.playerId, groupId: x.groupId })),
    seed,
    chosen: [...result.draw.chosen],
  };
}

/**
 * RUL-010 Default (seed order): records one random draw for every set of level players of different groups
 * who all qualify and whose order is still open, each with its own server-made seed, stored in
 * `divisions.tie_draw` and audited. No extra matches. A tie that has a recorded draw is never drawn again:
 * the stored order is returned. Refused (409) while the result is provisional or a tie for a spot is open.
 * Lock order: the division lock first, then the read, so two requests cannot draw twice.
 */
export async function drawSeedTies(
  db: Db,
  divisionId: string,
  actor: string = DEFAULT_ACTOR,
): Promise<{ drawn: number }> {
  return db.transaction(async (tx) => {
    const t = tx as unknown as Db;
    await lockDivisions(t, [divisionId]); // the division lock first (see lockDivisions), then the reads
    const { input, tournamentId } = await load(t, divisionId);
    if (await playoffBegun(t, { id: divisionId, stage: input.division.stage }, false)) throw new AppError(409, ERROR_CODES.INVALID_STATE, 'stage');
    const first = computeQualifiers(input);
    if (first.view.status === 'settled') return { drawn: 0 };
    if (first.view.status !== 'seed_draw_pending') throw new AppError(409, ERROR_CODES.INVALID_STATE, 'status');

    const before = readStoredDraws(input.division.tieDraw);
    // What cannot be read is never overwritten: refuse instead.
    if (!before.ok) throw new AppError(409, ERROR_CODES.INVALID_STATE, 'tieDraw');
    const fresh = first.pending.map(makeDraw);
    const after = [...before.draws.filter((d) => !fresh.some((f) => f.kind === d.kind && f.key === d.key)), ...fresh];
    await t.update(divisions).set({ tieDraw: serializeDraws(before, after) }).where(eq(divisions.id, divisionId));
    for (const draw of fresh) {
      // One entry per player of the tie, so that the audit filter by player (ADM-005) finds the draw.
      for (const p of draw.players) {
        await auditService.record(t, {
          who: actor,
          what: 'playoffs.seed_draw',
          before: null,
          after: { divisionId, position: draw.position, seed: draw.seed, chosen: draw.chosen },
          playerId: p.playerId,
        });
      }
    }
    await emitBracketChanged(t, { tournamentId });
    // Only the count goes back (and into the stored reply): the client reads the result with the GET.
    return { drawn: fresh.length };
  });
}

export const playoffsService = { getQualifiers, setQualifiersRule, drawSeedTies };
