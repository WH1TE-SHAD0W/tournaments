import { createHash, randomInt, randomUUID } from 'node:crypto';
import { and, count, eq, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import {
  MAX_SEED,
  drawTie,
  miniRoundRobinMatches,
  planBracketMatches,
  playInMatch,
  previewBracket,
  type Bracket,
  type BracketMode,
  type BracketPreviewRefusal,
  type BracketQualifier,
  type OpenTie,
  type PlayerComparison,
  ONE_GROUP_BRACKET_MIN,
  groupPlacings,
  oneGroupAdvancing,
} from '@tournaments/rules';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { auditService } from '../audit/service.js';
import { divisions } from '../divisions/schema.js';
import { divisionsService } from '../divisions/service.js';
import { groups, groupMemberships } from '../divisions/group-schema.js';
import { emitBracketChanged, emitStageChanged, emitStandingsChanged } from '../live/service.js';
import { players } from '../registration/schema.js';
import { games, matches } from '../scoring/schema.js';
import { resolveMatchBestOf } from '../scoring/service.js';
import { refillTableQueues } from '../tables/service.js';
import { getStandingsSettings } from '../tournament/service.js';
import {
  bracketCanBeConfirmed,
  computeQualifiers,
  skipsBracketOf,
  type ComputeInput,
  type LastSpotDecider,
  type PendingDraw,
  type QualifiersStatus,
  type QualifiersView,
} from './compute.js';
import { advanceDecidedMatches } from './advance.js';
import { previewResultChange as previewKnockOn, type KnockOnPreview, type ResultChange } from './knock-on.js';
import { resetAfterWinnerChange } from './reset.js';
import { GROUP_STAGE_INCOMPLETE, assertBracketOpen, groupStageOf, type GroupStageView } from './groupStage.js';
import { deciderId, groupTieEntry, readStoredDraws, serializeDraws, tieKey } from './drawStore.js';
import { loadDivisionBracket, placingsOf, placingsVersion, storeDivisionPlacings, writePlacings, type PlacingsOutcome } from './placings.js';
// BRK-001 item 2: forcing the group stage complete (list, walkover, cancel); the logic lives in forceGroupStage.ts.
export { forceCancel, forceWalkover, listUnplayedGroupMatches, type CancelResult, type UnplayedMatch, type UnplayedMatchesView } from './forceGroupStage.js';
import type { CompleteDivisionInput, ConfirmBracketInput, QualifiersRuleInput, StoredDraw, TieDeciderInput } from './schemas.js';

const DEFAULT_ACTOR = 'admin@tournaments.sk';

/** BRK-001 item 4 (#1321): the bracket preview's blocker and the confirmation's refusal for a division without a bracket. */
export const SMALL_DIVISION = 'small_division' as const;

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
 * Reads a division's group stage and its bracket's players in a fixed number of queries (whatever the number of groups,
 * players and matches) and hands it to the pure computation. A division that does not exist is a 404.
 */
async function load(db: Db, divisionId: string): Promise<{ input: ComputeInput; tournamentId: string; bracketMode: BracketMode }> {
  const [division] = await db.select().from(divisions).where(eq(divisions.id, divisionId)).limit(1);
  if (!division) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  // The standings settings of the division's own tournament (ADM-011 item 3).
  const settings = await getStandingsSettings(db, division.tournamentId);
  const groupRows = await db
    .select({ id: groups.id, name: groups.name, locked: groups.locked })
    .from(groups)
    .where(eq(groups.divisionId, divisionId));
  const members = await db
    .select({ groupId: groupMemberships.groupId, playerId: players.id, name: players.name, nickname: players.nickname, status: players.status, clubPlayer: players.clubPlayer })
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
  const bracketRows = await db
    .select({ playerAId: matches.playerAId, playerBId: matches.playerBId })
    .from(matches)
    .where(and(eq(matches.divisionId, divisionId), eq(matches.stage, 'playoff')));
  const gameRows = await db
    .select({ matchId: games.matchId, index: games.index, pointsA: games.pointsA, pointsB: games.pointsB })
    .from(games)
    .innerJoin(matches, eq(games.matchId, matches.id))
    .where(eq(matches.divisionId, divisionId));
  return {
    tournamentId: division.tournamentId,
    bracketMode: division.bracketMode,
    input: {
      division: {
        id: division.id, name: division.name, stage: division.stage, qualifiersMode: division.qualifiersMode,
        qualifiersCount: division.qualifiersCount, tieDecider: division.tieDecider, tieDraw: division.tieDraw,
        oneGroupPlayoff: division.oneGroupPlayoff,
      },
      groups: groupRows, members, matches: matchRows, deciderMatches: deciderRows, games: gameRows, settings,
      bracketPlayers: new Set(bracketRows.flatMap((m) => [m.playerAId, m.playerBId]).filter((id): id is string => id !== null)),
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
 * cannot work (more than the largest group, or than the division's active players; under 4 for one group with a
 * bracket, BRK-002 item 4) and any change once the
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
    // BRK-002 item 4: one group with a bracket sends at least 4 on, so that it has semi-finals and a third-place match.
    if (input.count < ONE_GROUP_BRACKET_MIN) {
      const { input: state } = await load(t, divisionId);
      if (state.groups.length === 1 && !skipsBracketOf(state)) throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'count');
    }

    await t.update(divisions).set({ qualifiersMode: input.mode, qualifiersCount: input.count }).where(eq(divisions.id, divisionId));
    await auditService.record(t, {
      who: actor,
      divisionId,
      what: 'division.qualifiers',
      before: { divisionId, mode: division.qualifiersMode, count: division.qualifiersCount },
      after: { divisionId, mode: input.mode, count: input.count },
    });
    await emitStandingsChanged(t, { tournamentId: division.tournamentId });
    return { divisionId, mode: input.mode, count: input.count };
  });
}

/** DIV-014 item 9: the eligible players in the division's groups when it is one group, else null. */
async function eligibleOfOneGroup(tx: Db, divisionId: string): Promise<number | null> {
  const rows = await tx
    .select({ groupId: groups.id, status: players.status, clubPlayer: players.clubPlayer })
    .from(groups)
    .leftJoin(groupMemberships, eq(groupMemberships.groupId, groups.id))
    .leftJoin(players, eq(groupMemberships.playerId, players.id))
    .where(eq(groups.divisionId, divisionId));
  if (new Set(rows.map((r) => r.groupId)).size !== 1) return null;
  return rows.filter((r) => r.status !== null && r.status !== 'withdrawn' && r.clubPlayer !== true).length;
}

/** DIV-014 item 9: a division of one group where every eligible player advances ("Všetci", BRK-002 item 4). */
export async function everyoneAdvances(tx: Db, divisionId: string): Promise<boolean> {
  const eligible = await eligibleOfOneGroup(tx, divisionId);
  if (eligible === null) return false;
  const [division] = await tx.select({ count: divisions.qualifiersCount }).from(divisions).where(eq(divisions.id, divisionId)).limit(1);
  return division !== undefined && oneGroupAdvancing(division.count, eligible) === eligible;
}

/**
 * DIV-014 item 9: after a player was placed by hand into a group where everyone advanced, everyone still does. "Všetci"
 * chosen after a smaller number is stored as a number of players, so that number grows with the group; a stored number
 * under 4 means everyone already. The caller holds the division lock.
 */
export async function keepEveryoneAdvancing(tx: Db, divisionId: string, actor: string): Promise<void> {
  const eligible = await eligibleOfOneGroup(tx, divisionId);
  if (eligible === null || (await everyoneAdvances(tx, divisionId))) return;
  const [division] = await tx.select().from(divisions).where(eq(divisions.id, divisionId)).limit(1);
  if (!division) return;
  await tx.update(divisions).set({ qualifiersCount: eligible }).where(eq(divisions.id, divisionId));
  await auditService.record(tx, {
    who: actor,
    divisionId,
    what: 'division.qualifiers',
    before: { divisionId, mode: division.qualifiersMode, count: division.qualifiersCount },
    after: { divisionId, mode: division.qualifiersMode, count: eligible },
  });
  await emitStandingsChanged(tx, { tournamentId: division.tournamentId });
}

/** BRK-003 AC2: the matches of a decider, as pure data for the scheduler (no id yet). */
interface NewDeciderMatch {
  player1Id: string;
  player2Id: string;
  round: number;
}

/** The tie a decider is chosen for. */
interface DeciderTarget {
  open: OpenTie;
  position: number;
  decider: LastSpotDecider | null;
}

const tiedPlayers = (players: ReadonlyArray<{ playerId: string; groupId: string }>) => players.map((p) => ({ playerId: p.playerId, groupId: p.groupId }));

/** The tie for the last spot the criterion left level, or null when there is none to decide. */
function lastSpotTarget(view: QualifiersView): DeciderTarget | null {
  const last = view.lastSpotTie;
  const stillTied = last?.criterion?.stillTied;
  // It comes after the ties inside groups, which change who is compared (RUL-010 item 5).
  if (view.status !== 'ties_to_settle' || view.groupTies.length > 0 || !last || !stillTied || stillTied.players.length !== last.players.length) return null;
  return { open: { players: tiedPlayers(stillTied.players), spots: stillTied.spots, position: last.position }, position: last.position, decider: last.decider };
}

/** RUL-010 item 5: the tie inside the group that crosses the cut, or null. */
function groupTieTarget(view: QualifiersView, groupId: string): DeciderTarget | null {
  const tie = view.status === 'ties_to_settle' ? view.groupTies.find((t) => t.groupId === groupId && t.heldBack) : undefined;
  return tie ? { open: { players: tiedPlayers(tie.players), spots: tie.players.length, position: tie.positionFrom }, position: tie.positionFrom, decider: tie.decider } : null;
}

/**
 * BRK-003 AC1-AC3, PLT-001: the admin chooses the decider for the spot a tie still holds, or for a tie inside a
 * group that crosses the cut (`groupId`, RUL-010 item 5), once the criterion
 * has not broken it (RUL-010 item 1). A play-in or a mini round-robin creates its matches (stage `decider`,
 * no group) and deals them into the table queues like any match (RUL-012 item 7, #1557); a draw is
 * made now with a server seed, stored in `divisions.tie_draw` and audited with the players. Refused (409)
 * while another decider is waiting for its matches, and when no spot is open. Lock order: the division lock first,
 * then the reads; the table queue lock comes last, inside the refill.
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
    const target = input.groupId === undefined ? lastSpotTarget(view) : groupTieTarget(view, input.groupId);
    if (!target) throw new AppError(409, ERROR_CODES.INVALID_STATE, 'no_open_tie');
    if (target.decider && target.decider.status !== 'still_tied') throw new AppError(409, ERROR_CODES.INVALID_STATE, 'decider_waiting');

    const { open, position } = target;
    // For a tie inside a group a draw orders all of its players, so its seeds are settled too (RUL-010 item 5).
    const key = tieKey(position, open.players);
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
      entry = { kind: 'tie_decider', key, position: position, players: [...open.players], decider: 'draw', seed, chosen, spots: open.spots };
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
      entry = { kind: 'tie_decider', key, position: position, players: [...open.players], decider: input.decider, matchIds, chosen: [], spots: open.spots };
    }

    // A tie inside a group is found by its players alone, so its older record is replaced also from another position.
    const older = input.groupId === undefined ? undefined : groupTieEntry(before.draws, 'tie_decider', open.players);
    const after = [...before.draws.filter((d) => d !== older && !(d.kind === 'tie_decider' && d.key === key)), entry];
    await t.update(divisions).set({ tieDraw: serializeDraws(before, after) }).where(eq(divisions.id, divisionId));
    for (const p of open.players) {
      // One entry per player of the tie, so that the audit filter by player (ADM-005) finds the decider.
      await auditService.record(t, {
        who: actor,
        what: 'playoffs.tie_decider',
        before: null,
        after: { divisionId, position: position, decider: input.decider, spots: open.spots, matchIds, seed, chosen },
        playerId: p.playerId,
      });
    }
    // Also after a draw: matches of an earlier decider that no longer count leave the queues.
    await refillTableQueues(tx, { tournamentId, actorWho: actor });
    await emitBracketChanged(t, { tournamentId });
    return { divisionId, decider: input.decider, matchIds, seed, chosen };
  });
}

/**
 * BRK-003 (#1557): the decider matches that still decide something: those of a tie that is open in the division as it is
 * now. A tie changes after its decider was chosen when a player of it is withdrawn or marked as a club player, when a
 * group result is corrected or when another decider is chosen; the matches of the old tie are then not in this set, and
 * the table queues leave them out (`refillTableQueues`). They are in it again if the change is taken back.
 */
export async function openDeciderMatchIds(db: Db, divisionId: string): Promise<Set<string>> {
  const { input } = await load(db, divisionId);
  // No cut, no tie to decide: the bracket is confirmed, or one group plays without a bracket (DIV-005 items 4 to 6).
  if (input.division.stage !== 'group_stage' || skipsBracketOf(input)) return new Set();
  const { view } = computeQualifiers(input);
  return new Set([view.lastSpotTie?.decider, ...view.groupTies.map((t) => t.decider)].flatMap((d) => d?.matchIds ?? []));
}

/**
 * RUL-010 item 2 (#1622): call before a player of the division withdraws or gets a club mark, under the division lock. The
 * result of a finished decider stands afterwards; one that still waits for a result does not, whatever happens to its
 * matches later (the walkovers of the withdrawal, a match in play that ends). So the deciders waiting now are noted in
 * `divisions.tie_draw` (`leftUnfinished`); one that is in use at the next call is judged again. The first call also notes
 * the deciders nobody uses any more: they were given up before #1622 and stay so.
 */
export async function noteUnfinishedDeciders(db: Db, divisionId: string): Promise<void> {
  const [division] = await db.select({ tieDraw: divisions.tieDraw, stage: divisions.stage }).from(divisions).where(eq(divisions.id, divisionId)).limit(1);
  if (!division || division.tieDraw === null || division.stage !== 'group_stage') return;
  const read = readStoredDraws(division.tieDraw);
  if (!read.ok) return;
  const { input } = await load(db, divisionId);
  const used = computeQualifiers(input).deciders;
  const open = new Set(input.deciderMatches.filter((m) => ['scheduled', 'called', 'in_play'].includes(m.status)).map((m) => m.id));
  const unfinished = (d: StoredDraw): boolean => {
    const now = used.find((u) => (d.matchIds?.length ? u.matchIds[0] === d.matchIds[0] : u.kind === 'draw' && u.seed === d.seed));
    if (now) return now.status === 'waiting';
    // Not used now: a corrected result set it aside, or its players left before.
    return !read.leftUnfinished || read.leftUnfinished.includes(deciderId(d)) || (d.matchIds ?? []).some((id) => open.has(id));
  };
  const leftUnfinished = read.draws.filter((d) => d.kind === 'tie_decider' && unfinished(d)).map(deciderId);
  await db.update(divisions).set({ tieDraw: serializeDraws({ ...read, leftUnfinished }, read.draws) }).where(eq(divisions.id, divisionId));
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
 * RUL-010 item 4 (seed order): records one random draw for every set of level players of different groups, or of
 * one group (#1525, #1533), who all qualify and whose order is still open, each with its own server-made seed, stored in
 * `divisions.tie_draw` and audited. No extra matches. A tie that has a recorded draw is never drawn again:
 * the stored order is returned. Refused (409) while the result is provisional or when nothing waits for
 * a draw. A draw inside a group can be made while other ties are open (item 5).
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
    if (first.pending.length === 0) throw new AppError(409, ERROR_CODES.INVALID_STATE, 'status');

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

/** A qualifier of the preview: seed, id, and for the admin the name and group (never age, sex or contact details). */
export interface PreviewQualifier {
  seed: number;
  playerId: string;
  name: string;
  nickname: string | null;
  groupId: string;
  groupName: string;
}

/**
 * Why the bracket cannot be confirmed now: the qualifiers are not final (`not_settled`, see `status`), the bracket is
 * already confirmed (`confirmed`), or fewer than two players qualify (`too_few_qualifiers`).
 */
export type BracketBlocker = 'not_settled' | 'confirmed' | typeof GROUP_STAGE_INCOMPLETE | typeof SMALL_DIVISION | BracketPreviewRefusal;

/**
 * BRK-004 item 1: what the admin's preview shows. `brackets` holds the bracket in both modes and `players` the match
 * counts per player under each; both are null or empty until the qualifiers and their seeds are final. `version` is
 * the optimistic lock of the confirmation (PLT-001): it changes whenever the qualifiers, their seeds or the stage do.
 */
export interface BracketPreviewView {
  divisionId: string;
  status: QualifiersStatus;
  canConfirm: boolean;
  blocker: BracketBlocker | null;
  /** The mode the preview opens with: the division's stored mode (`byes` unless the admin chose otherwise). */
  defaultMode: BracketMode;
  version: string | null;
  qualifiers: PreviewQualifier[];
  /** Owner's answer of 17 Dec 2026: the counts are equal in both modes, so the screen shows them once with a note. */
  countsSameInBothModes: boolean | null;
  players: PlayerComparison[];
  brackets: Record<BracketMode, Bracket> | null;
}

/** The fingerprint the confirmation must echo: the stage and every qualifier's seed, id and group. Ids only. */
function previewVersion(divisionId: string, stage: string, qualifiers: readonly BracketQualifier[]): string {
  const ordered = [...qualifiers].sort((a, b) => a.seed - b.seed).map((q) => [q.seed, q.playerId, q.groupId]);
  return createHash('sha256').update(JSON.stringify([divisionId, stage, ordered])).digest('hex').slice(0, 32);
}

function previewOf(view: QualifiersView, stage: string, bracketMode: BracketMode): BracketPreviewView {
  const empty: BracketPreviewView = {
    divisionId: view.divisionId, status: view.status, canConfirm: false, blocker: null, defaultMode: bracketMode,
    version: null, qualifiers: [], countsSameInBothModes: null, players: [], brackets: null,
  };
  if (view.status === 'confirmed') return { ...empty, blocker: 'confirmed' };
  if (!bracketCanBeConfirmed(view)) return { ...empty, blocker: 'not_settled' };
  const qualifiers: PreviewQualifier[] = view.qualifiers
    .map((q) => ({ seed: q.seed, playerId: q.playerId, name: q.name, nickname: q.nickname, groupId: q.groupId, groupName: q.groupName }))
    .sort((a, b) => a.seed - b.seed);
  const seeded: BracketQualifier[] = qualifiers.map((q) => ({ seed: q.seed, playerId: q.playerId, groupId: q.groupId }));
  const built = previewBracket(seeded);
  if (!built.ok) return { ...empty, qualifiers, blocker: built.reason };
  return {
    ...empty,
    canConfirm: true,
    version: previewVersion(view.divisionId, stage, seeded),
    qualifiers,
    countsSameInBothModes: built.preview.countsSameInBothModes,
    players: [...built.preview.players],
    brackets: { byes: built.preview.brackets.byes, play_in: built.preview.brackets.play_in },
  };
}

/**
 * BRK-004 item 1: the bracket in mode byes and play-in, with how many matches each player would play under each.
 * Read only: nothing is chosen or saved. The brackets come from `packages/rules` (`previewBracket`).
 */
export async function getBracketPreview(db: Db, divisionId: string): Promise<BracketPreviewView> {
  const { input, bracketMode } = await load(db, divisionId);
  const view = computeQualifiers(input).view;
  const closed = (blocker: BracketBlocker): BracketPreviewView => ({
    divisionId: view.divisionId, status: view.status, canConfirm: false, blocker, defaultMode: bracketMode,
    version: null, qualifiers: [], countsSameInBothModes: null, players: [], brackets: null,
  });
  // BRK-001 item 4 (#1498): one group without a bracket (DIV-005 items 4 to 6): the division completes from its group
  // standings (BRK-006 item 4).
  // Completed, such a division still has no bracket (it never entered `playoffs`), so it keeps the same answer.
  if (skipsBracketOf(input) && input.division.stage !== 'playoffs' && (input.division.stage !== 'completed' || (await loadDivisionBracket(db, divisionId)).length === 0)) {
    return closed(SMALL_DIVISION);
  }
  // BRK-001 item 1: the bracket opens only once every group match is finished. The answer stays a 200 so that the
  // admin screen keeps showing the qualifiers so far; it carries the code as its blocker and nothing to confirm.
  if (!groupStageOf(input).bracketOpen) return closed(GROUP_STAGE_INCOMPLETE);
  return previewOf(view, input.division.stage, bracketMode);
}

/** BRK-001 item 1: whether the division's group stage is complete and the bracket preview can be opened. Read only. */
export async function getGroupStage(db: Db, divisionId: string): Promise<GroupStageView> {
  const { input } = await load(db, divisionId);
  return groupStageOf(input);
}

export interface ConfirmBracketResult {
  divisionId: string;
  mode: BracketMode;
  stage: 'playoffs';
  /** Every bracket match created, in bracket order (the final last). */
  matchIds: string[];
  /** Matches whose two players are known now (the others wait for a winner). */
  readyMatchIds: string[];
  /** Matches dealt into a table queue by this confirmation. */
  dealtMatchIds: string[];
}

/**
 * BRK-004 item 3, BRK-001 item 3, PLT-001: confirms the bracket in the chosen mode. Creates every bracket match
 * (stage `playoff`, status `scheduled`, the players known now, the others empty until a winner fills them) with its
 * links (winner to match X slot A or B; a semi-final loser to the third-place match) and its round's best-of
 * (DIV-010, `resolveMatchBestOf`), stores the mode, moves the division to `playoffs` (DIV-004, through the
 * divisions service), audits it and deals the matches whose players are known into the table queues.
 *
 * Refused (409) once confirmed or once a playoff match exists (`stage`), while the qualifiers or seeds are not final
 * (`not_settled`, `bracketCanBeConfirmed`), with fewer than two qualifiers, and when `version` is not the preview's
 * (`STALE_VERSION`: the qualifiers or seeds changed since the admin looked). Lock order: the division lock first,
 * then the reads; the table queue lock comes last, inside the refill.
 */
export async function confirmBracket(
  db: Db,
  divisionId: string,
  input: ConfirmBracketInput,
  actor: string = DEFAULT_ACTOR,
): Promise<ConfirmBracketResult> {
  return db.transaction(async (tx) => {
    const t = tx as unknown as Db;
    await lockDivisions(t, [divisionId]); // the division lock first (see lockDivisions), then the reads
    const { input: state, tournamentId, bracketMode } = await load(t, divisionId);
    const stageBefore = state.division.stage;
    if (await playoffBegun(t, { id: divisionId, stage: stageBefore }, false)) throw new AppError(409, ERROR_CODES.INVALID_STATE, 'stage');
    // BRK-001 item 4 (#1498): one group without a bracket never enters one.
    if (skipsBracketOf(state)) throw new AppError(409, ERROR_CODES.INVALID_STATE, SMALL_DIVISION);
    assertBracketOpen(state); // BRK-001 item 1: never while a group match is unfinished
    const preview = previewOf(computeQualifiers(state).view, stageBefore, bracketMode);
    if (!preview.canConfirm || !preview.brackets) throw new AppError(409, ERROR_CODES.INVALID_STATE, preview.blocker ?? 'not_settled');
    if (preview.version !== input.version) throw new AppError(409, ERROR_CODES.STALE_VERSION, 'version');

    const plan = planBracketMatches(preview.brackets[input.mode]);
    const idOf = new Map(plan.map((m) => [m.key, randomUUID()]));
    const linked = (key: string | null) => (key === null ? null : idOf.get(key) ?? null);
    const bestOf = new Map<number, number>();
    // DIV-010 item 4: rows count from the final, so each round is placed by the bracket's number of main rounds.
    const mainRounds = Math.max(0, ...plan.map((m) => m.round));
    for (const round of new Set(plan.map((m) => m.round))) bestOf.set(round, await resolveMatchBestOf(t, divisionId, 'playoff', round, mainRounds));
    await t.insert(matches).values(
      plan.map((m) => ({
        id: idOf.get(m.key)!, divisionId, groupId: null, stage: 'playoff' as const, round: m.round,
        playerAId: m.playerAId, playerBId: m.playerBId, status: 'scheduled' as const, bestOf: bestOf.get(m.round) ?? 3,
        nextMatchId: linked(m.nextMatchKey), nextMatchSlot: m.nextSlot,
        loserNextMatchId: linked(m.loserNextMatchKey), loserNextMatchSlot: m.loserNextSlot,
      })),
    );
    await t.update(divisions).set({ bracketMode: input.mode }).where(eq(divisions.id, divisionId));
    // DIV-004 (#166): the stage moves through the divisions service, which audits it (`division.update_stage`).
    await divisionsService.updateDivisionStage(t, divisionId, { stage: 'playoffs' }, actor);

    const matchIds = plan.map((m) => idOf.get(m.key)!);
    const readyMatchIds = plan.filter((m) => m.ready).map((m) => idOf.get(m.key)!);
    await auditService.record(t, {
      who: actor,
      what: 'playoffs.confirm_bracket',
      before: { divisionId, stage: stageBefore, bracketMode },
      after: {
        divisionId, stage: 'playoffs', bracketMode: input.mode,
        seeds: preview.qualifiers.map((q) => ({ seed: q.seed, playerId: q.playerId })),
        matchIds, readyMatchIds,
      },
    });
    await emitStageChanged(t, { tournamentId });
    await emitBracketChanged(t, { tournamentId });
    // BRK-004 item 3 (#412): the known pairings are dealt like any match (TAB-002); the rest follow as winners advance.
    const dealt = await refillTableQueues(tx, { tournamentId, actorWho: actor });
    const created = new Set<string>(matchIds);
    return {
      divisionId, mode: input.mode, stage: 'playoffs', matchIds, readyMatchIds,
      dealtMatchIds: dealt.assigned.map((a) => a.matchId).filter((id) => created.has(id)),
    };
  });
}

/**
 * BRK-006: the division's final placings for the admin. `status`:
 * - `no_bracket`: the division is not in its playoffs yet (stage before `playoffs`);
 * - `waiting`: the final or the third-place match is not decided (`reason` says which);
 * - `fixed`: places 1 to 4 are fixed and the admin can complete the division (`canComplete`, `version`);
 * - `completed`: the division is complete; the places are the stored ones.
 * Names are for the admin only (this router is admin-only); never age, sex or contact details.
 */
export interface FinalPlacingsView {
  divisionId: string;
  stage: string;
  status: 'no_bracket' | 'waiting' | 'fixed' | 'completed';
  reason: string | null;
  canComplete: boolean;
  version: string | null;
  placings: { place: number; playerId: string; name: string; nickname: string | null }[];
}

/** The names an admin screen shows (REG-008 item 6); exports read `name` only (item 8). */
interface PlayerNames {
  name: string;
  nickname: string | null;
}

async function namesOf(db: Db, ids: readonly string[]): Promise<Map<string, PlayerNames>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select({ id: players.id, name: players.name, nickname: players.nickname }).from(players).where(inArray(players.id, [...ids]));
  return new Map(rows.map((r) => [r.id, { name: r.name, nickname: r.nickname }]));
}

async function placingsView(db: Db, division: { id: string; stage: string }): Promise<{ view: FinalPlacingsView; outcome: PlacingsOutcome | null }> {
  const base: FinalPlacingsView = {
    divisionId: division.id, stage: division.stage, status: 'no_bracket', reason: null, canComplete: false, version: null, placings: [],
  };
  if (division.stage === 'completed') {
    const stored = await db
      .select({ playerId: players.id, place: players.finalPlacing, name: players.name, nickname: players.nickname })
      .from(players)
      .where(and(eq(players.divisionId, division.id), isNotNull(players.finalPlacing)));
    const placings = stored.map((p) => ({ place: p.place!, playerId: p.playerId, name: p.name, nickname: p.nickname })).sort((a, b) => a.place - b.place);
    return { view: { ...base, status: 'completed', placings }, outcome: null };
  }
  if (division.stage === 'group_stage') {
    const small = await groupPlacingsOf(db, division.id);
    if (!small) return { view: base, outcome: null };
    return fixedOrWaiting(db, division, base, small);
  }
  if (division.stage !== 'playoffs') return { view: base, outcome: null };
  return fixedOrWaiting(db, division, base, placingsOf(await loadDivisionBracket(db, division.id)));
}

/**
 * BRK-006 item 4 (#1321): the placings of a division without a bracket, from its one group's standings: the same
 * ranked table as the public Groups tab (RUL-007, RUL-008), places 1 to 4 for the eligible players (`groupPlacings`).
 * Null when the division goes on to a bracket. While a group match is undecided the outcome is
 * `group_stage_incomplete`. Withdrawn players and club players (ADM-018, BRK-006 item 3) take no place; the next
 * eligible player moves up.
 */
async function groupPlacingsOf(db: Db, divisionId: string): Promise<PlacingsOutcome | null> {
  const { input, tournamentId } = await load(db, divisionId);
  if (!skipsBracketOf(input)) return null;
  if (!groupStageOf(input).complete) return { ok: false, reason: GROUP_STAGE_INCOMPLETE };
  // Loaded on use: the public module imports this one (the cut line), so a static import would close a cycle.
  const { getPublicStandings } = await import('../public/service.js');
  const table = await getPublicStandings(db, { divisionId }, tournamentId);
  const rows = (table?.divisions.find((d) => d.id === divisionId)?.groups ?? []).flatMap((g) => g.standings);
  const ineligible = new Set(input.members.filter((m) => m.status === 'withdrawn' || m.clubPlayer === true).map((m) => m.playerId));
  const placings = groupPlacings(rows.map((r) => ({ playerId: r.playerId, position: r.position, eligible: !ineligible.has(r.playerId) })));
  return { ok: true, placings: placings.map((p) => ({ place: p.place, playerId: p.playerId })) };
}

async function fixedOrWaiting(
  db: Db,
  division: { id: string; stage: string },
  base: FinalPlacingsView,
  outcome: PlacingsOutcome,
): Promise<{ view: FinalPlacingsView; outcome: PlacingsOutcome }> {
  if (!outcome.ok) return { view: { ...base, status: 'waiting', reason: outcome.reason }, outcome };
  const names = await namesOf(db, outcome.placings.map((p) => p.playerId));
  return {
    view: {
      ...base,
      status: 'fixed',
      canComplete: true,
      version: placingsVersion(division.id, division.stage, outcome),
      placings: outcome.placings.map((p) => ({ place: p.place, playerId: p.playerId, ...(names.get(p.playerId) ?? { name: '', nickname: null }) })),
    },
    outcome,
  };
}

/** BRK-006 item 1: the division's placings 1 to 4 once its final and third-place match are decided. Read only. */
export async function getFinalPlacings(db: Db, divisionId: string): Promise<FinalPlacingsView> {
  const [division] = await db.select({ id: divisions.id, stage: divisions.stage }).from(divisions).where(eq(divisions.id, divisionId)).limit(1);
  if (!division) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  return (await placingsView(db, division)).view;
}

/**
 * BRK-006 item 1, DIV-004, PLT-001: the admin moves the division to `completed` once its placings are fixed. Stores
 * the placings (if the bracket refresh has not already), moves the stage through the divisions service (which audits
 * it as `division.update_stage`), audits `playoffs.complete` with ids only and sends the `stage` refresh in the same
 * transaction. From then on the places stay as stored (the bracket refresh only reads divisions in their playoffs).
 *
 * A division without a bracket (BRK-006 item 4, #1321) completes the same way from `group_stage`, with the places of its
 * group standings. Refused (409) before the playoffs (or the complete group stage of such a division) or once complete
 * (`stage`), while the final or the third-place match is undecided
 * (`final_not_decided`, `third_place_not_decided`, ...), and when `version` is not the one `getFinalPlacings` gave
 * (`STALE_VERSION`: a result was corrected since the admin looked). The division lock comes first, as in
 * `confirmBracket`.
 */
export async function completeDivision(
  db: Db,
  divisionId: string,
  input: CompleteDivisionInput,
  actor: string = DEFAULT_ACTOR,
): Promise<FinalPlacingsView> {
  return db.transaction(async (tx) => {
    const t = tx as unknown as Db;
    await lockDivisions(t, [divisionId]);
    const [division] = await t
      .select({ id: divisions.id, stage: divisions.stage, tournamentId: divisions.tournamentId })
      .from(divisions)
      .where(eq(divisions.id, divisionId))
      .limit(1);
    if (!division) throw new AppError(404, ERROR_CODES.NOT_FOUND);
    // BRK-006 item 4 (#1321): a division without a bracket completes from `group_stage`.
    const fromGroups = division.stage === 'group_stage' && (await groupPlacingsOf(t, divisionId)) !== null;
    if (division.stage !== 'playoffs' && !fromGroups) throw new AppError(409, ERROR_CODES.INVALID_STATE, 'stage');
    const { view, outcome } = await placingsView(t, division);
    if (!outcome || !outcome.ok) throw new AppError(409, ERROR_CODES.INVALID_STATE, view.reason ?? 'placings');
    if (view.version !== input.version) throw new AppError(409, ERROR_CODES.STALE_VERSION, 'version');

    if (fromGroups) await writePlacings(tx, divisionId, outcome.placings, actor);
    else await storeDivisionPlacings(tx, divisionId, await loadDivisionBracket(t, divisionId), actor);
    // DIV-004: the stage moves through the divisions service, which audits it (`division.update_stage`).
    await divisionsService.updateDivisionStage(t, divisionId, { stage: 'completed' }, actor);
    await auditService.record(t, {
      who: actor,
      tournamentId: division.tournamentId,
      what: 'playoffs.complete',
      before: { divisionId, stage: division.stage },
      after: { divisionId, stage: 'completed', placings: outcome.placings },
    });
    await emitStageChanged(t, { tournamentId: division.tournamentId });
    return { ...view, stage: 'completed', status: 'completed', canComplete: false, version: null };
  });
}

/**
 * BRK-006 item 1: whether the division's final placings are fixed (the final and, when there is one, the third-place
 * match decided). Read only; the divisions stage route asks this before a move to `completed` (#936), so the divisions
 * module never reads the bracket itself.
 */
export async function placingsFixed(db: Db, divisionId: string): Promise<boolean> {
  // BRK-006 item 4 (#1321): a division without a bracket is fixed once its group placings are decided and stored
  // (`completeDivision` stores them first), so the stage route alone never completes it without its places.
  const [division] = await db.select({ stage: divisions.stage }).from(divisions).where(eq(divisions.id, divisionId)).limit(1);
  if (division?.stage === 'group_stage') {
    const outcome = await groupPlacingsOf(db, divisionId);
    if (outcome) {
      if (!outcome.ok) return false;
      const stored = await db
        .select({ playerId: players.id, place: players.finalPlacing })
        .from(players)
        .where(and(eq(players.divisionId, divisionId), isNotNull(players.finalPlacing)));
      const wanted = new Map(outcome.placings.map((p) => [p.playerId, p.place]));
      return stored.length === wanted.size && stored.every((p) => wanted.get(p.playerId) === p.place);
    }
  }
  return placingsOf(await loadDivisionBracket(db, divisionId)).ok;
}

/** BRK-001 item 4: whether the division has no bracket (DIV-005 items 4 to 6), so it never enters `playoffs`. */
export async function skipsBracketDivision(db: Db, divisionId: string): Promise<boolean> {
  return skipsBracketOf((await load(db, divisionId)).input);
}

/**
 * DIV-005 item 5: what follows a changed choice, in the transaction that stored it (the divisions service holds the
 * division lock). With a bracket the placings fixed from the group standings no longer stand, so they are cleared; the
 * public standings refresh, since the cut line follows the choice.
 */
export async function applyOneGroupPlayoff(tx: Db, divisionId: string, actor: string): Promise<void> {
  const { input, tournamentId } = await load(tx, divisionId);
  if (!skipsBracketOf(input)) await writePlacings(tx, divisionId, [], actor);
  await emitStandingsChanged(tx, { tournamentId });
}

export { advanceDecidedMatches, type AdvanceOutcome } from './advance.js';
export type { BracketEffect, KnockOnPreview, PlayerBrief, ResultChange } from './knock-on.js';
export { resetAfterWinnerChange, type BracketReset } from './reset.js';

/** SCO-012 item 3, ADM-006 item 2 (#415): the knock-on preview of a result change, read only (see knock-on.ts). */
export async function previewResultChange(db: Db, change: ResultChange): Promise<KnockOnPreview> {
  return previewKnockOn(db, change, load);
}

export const playoffsService = {
  getQualifiers, setQualifiersRule, drawSeedTies, getBracketPreview, confirmBracket, advanceDecidedMatches,
  getFinalPlacings, completeDivision, placingsFixed, previewResultChange, resetAfterWinnerChange, noteUnfinishedDeciders,
};

/** The pure computation behind `getQualifiers`, for a module that already holds the group stage (the public standings). */
export { computeQualifiers, recordedOrder, skipsBracketOf, type ComputeInput, type QualifiersView } from './compute.js';
