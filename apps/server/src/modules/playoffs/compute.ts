import {
  applyDecidedOrders,
  applyTieCriterion,
  cutPositions,
  drawTie,
  eligibleTiesOnly,
  groupTable,
  groupTieSide,
  oneGroupAdvancing,
  orderGroupTie,
  playerMatchResult,
  qualifiers as selectQualifiers,
  settleDecided,
  settleMiniRoundRobin,
  settlePlayIn,
  rankGroup,
  skipsBracket,
  type FinishedMatch,
  type GroupPlayerStats,
  type OneGroupPlayoff,
  type OpenTie,
  type RankedGroup,
  type Ranks,
  type RankingCriterion,
  type TieCriterion,
  type TiedPlayer,
} from '@tournaments/rules';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
// A pure helper (no queries) that turns stored matches and sets into the rules package's `FinishedMatch`,
// shared with the public standings so that both count a walkover and a retirement the same way.
import { toFinishedMatch, type GameRow, type MatchRow } from '../public/results.js';
import { deciderEntry, deciderId, drawnOrder, groupTieEntry, readStoredDraws, standingEntry, type Departure } from './drawStore.js';
import type { StoredDraw } from './schemas.js';

const UNFINISHED = new Set(['scheduled', 'called', 'in_play']);
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export interface ComputeInput {
  division: {
    id: string;
    name: string;
    stage: string;
    qualifiersMode: 'per_group' | 'total';
    qualifiersCount: number;
    tieDecider: TieCriterion;
    tieDraw: unknown;
    /** DIV-005 item 5: the organiser's choice for a division of one group; null is automatic. */
    oneGroupPlayoff: OneGroupPlayoff | null;
  };
  groups: ReadonlyArray<{ id: string; name: string; locked: boolean }>;
  /** `clubPlayer` (ADM-018): ranked in the group, never a qualifier; absent counts as false. */
  members: ReadonlyArray<{ groupId: string; playerId: string; name: string; nickname?: string | null; status: string; clubPlayer?: boolean }>;
  matches: ReadonlyArray<MatchRow & { groupId: string | null }>;
  /** The division's decider matches (BRK-003): no group, so they never change the group ranking. */
  deciderMatches: ReadonlyArray<MatchRow & { groupId: string | null }>;
  games: readonly GameRow[];
  /** The players of the division's playoff matches; empty before the bracket is confirmed, and without a bracket. */
  bracketPlayers: ReadonlySet<string>;
  settings: {
    points: { winPoints: number; playedLossPoints: number; walkoverLossPoints: number };
    criteria: RankingCriterion[];
  };
}

/** The division's players who are not withdrawn, and of those the ones who may advance (no club player, ADM-018). */
function playerCounts(members: ComputeInput['members']): { players: number; eligible: number } {
  const playing = members.filter((m) => m.status !== 'withdrawn');
  return { players: playing.length, eligible: playing.filter((m) => m.clubPlayer !== true).length };
}

/**
 * DIV-005 items 4 to 6, BRK-001 item 4: whether the division has no bracket and completes from its group standings.
 * Counted when asked, so a division that shrank after its start follows its new number of players. Every place of the
 * server that asks goes through here.
 */
export function skipsBracketOf(input: Pick<ComputeInput, 'groups' | 'members'> & { division: Pick<ComputeInput['division'], 'oneGroupPlayoff'> }): boolean {
  return skipsBracket({ groupCount: input.groups.length, ...playerCounts(input.members), choice: input.division.oneGroupPlayoff });
}

/**
 * How many advance: the stored rule, or for one group with a bracket the number of BRK-002 item 4. `everyone` is true
 * when that is every eligible player, so there is no cut line. Once the bracket is confirmed it decides (BRK-002 item 1):
 * the number is its players, and a later withdrawal changes neither.
 */
function advancingRule(input: ComputeInput): { rule: QualifiersView['rule']; everyone: boolean } {
  const { qualifiersMode: mode, qualifiersCount: set } = input.division;
  const stored = { rule: { mode, count: set }, everyone: false };
  if (input.groups.length !== 1) return stored;
  if (isConfirmed(input.division.stage)) {
    const inBracket = input.bracketPlayers;
    if (inBracket.size === 0) return stored;
    const leftOut = input.members.some((m) => m.clubPlayer !== true && !inBracket.has(m.playerId));
    return { rule: { mode, count: inBracket.size }, everyone: !(leftOut && inBracket.size === set) };
  }
  if (skipsBracketOf(input)) return stored;
  const { eligible } = playerCounts(input.members);
  const count = oneGroupAdvancing(set, eligible);
  return { rule: { mode, count }, everyone: count === eligible };
}

/** The bracket is confirmed: its players are the qualifiers and nothing is recomputed. */
const isConfirmed = (stage: string): boolean => stage === 'playoffs' || stage === 'completed';

export interface PlayerRef {
  playerId: string;
  name: string;
  /** REG-008 item 6, for the admin's screens; null when none. */
  nickname: string | null;
  groupId: string;
  groupName: string;
  /**
   * Withdrawn after the groups locked. Until the bracket is confirmed he takes no qualifying place (the next player
   * moves up) but still counts for the size of his group; his played matches and walkovers stand (DIV-009 AC2).
   */
  withdrawn: boolean;
}

export interface QualifierView extends PlayerRef {
  /** For level players of different groups whose order is not drawn yet: the first seed they share. */
  seed: number;
  seedTo: number;
  seedFinal: boolean;
  position: number;
}

export interface TieCriterionView {
  status: 'settled' | 'order_open' | 'still_tied';
  stillTied: { players: PlayerRef[]; spots: number } | null;
  /** Another rank of level players is hidden in `settled` or `eliminated`: check it after `stillTied` is settled. */
  otherLevelRanks: boolean;
}

/**
 * `confirmed`: the bracket is confirmed (stage `playoffs` or `completed`); the qualifiers are then the players of the
 * bracket matches (#412) and nothing is recomputed here.
 */
export type QualifiersStatus = 'no_groups' | 'provisional' | 'ties_to_settle' | 'seed_draw_pending' | 'settled' | 'confirmed';

/** One skipped club player of the bracket preview's "Preskočení" row and the eligible player who took their spot. */
export interface SkippedPair {
  skipped: { playerId: string; name: string; nickname: string | null };
  /** Null when the spot stays empty: nobody moved up (ADM-018, BRK-002 item 3). */
  movedUp: { playerId: string; name: string; nickname: string | null } | null;
}

/** A group's skipped club players (ADM-019 item 4). Groups without one have no entry. */
export interface SkippedGroupView {
  groupId: string;
  groupName: string;
  pairs: SkippedPair[];
}

export interface QualifiersView {
  divisionId: string;
  /** For one group with a bracket the number that really advances (BRK-002 item 4), not the stored one. */
  rule: { mode: 'per_group' | 'total'; count: number };
  /** BRK-002 item 4: one group with a bracket sends every eligible player on, so there is no cut line. */
  everyone: boolean;
  /** The division's own criterion, tried first on every tie (RUL-010 item 4); the admin's decider is for the last spot. */
  criterion: TieCriterion;
  status: QualifiersStatus;
  /** False while a group match is unfinished or no group is locked: every number below is provisional. */
  complete: boolean;
  unfinishedMatches: number;
  qualifiersFinal: boolean;
  seedsFinal: boolean;
  qualifiers: QualifierView[];
  cutLine: {
    total: number;
    groups: Array<{ groupId: string; groupName: string; size: number; qualifying: number; undecided: number }>;
  };
  /** Players of different groups, or of the only group (#1525), level on everything; they are ordered by the recorded draw. */
  seedTies: Array<{
    position: number;
    seedFrom: number;
    seedTo: number;
    ranks: Array<{ players: PlayerRef[]; drawn: boolean }>;
  }>;
  groupTies: Array<{
    groupId: string;
    groupName: string;
    players: PlayerRef[];
    positionFrom: number;
    positionTo: number;
    /** How many of them go through; null when that waits on the comparison between groups (a total). */
    spots: number | null;
    /**
     * RUL-010 item 5: the tie crosses the cut, so the admin chooses its decider and none of its players is in
     * `qualifiers`. False: all or none of them go through, and the recorded draw orders them.
     */
    heldBack: boolean;
    /** The decider of a tie that crosses the cut: its matches are not finished, or it separated nobody. */
    decider: LastSpotDecider | null;
  }>;
  /** Ties across the cut a decider has ordered (RUL-010 item 5); `chosen` are the players of the tie who go through. */
  settledGroupTies: Array<{ groupId: string; groupName: string; players: PlayerRef[]; decider: LastSpotDecider }>;
  /** Level players wait for the recorded draw; it can be made while other ties are open. */
  drawPending: boolean;
  /**
   * BRK-003: the tie for the last spot. Once a decider has placed some of its players clear, only the players still level
   * and the spots still open (RUL-010 item 4); the placed ones are in `qualifiers` or out.
   */
  lastSpotTie: { position: number; spots: number; players: PlayerRef[]; criterion: TieCriterionView | null; decider: LastSpotDecider | null } | null;
  /**
   * ADM-019 item 4 (BRK-004 item 7): per group, the club players a qualifying spot passed over and the eligible
   * player who moved up into each of their spots. Admin only: it names the mark's effect, so no public route
   * carries it (PRV-001 item 5).
   */
  skipped: SkippedGroupView[];
}

/**
 * The admin's decider for a tie for the last spot (BRK-003). `waiting`: its matches are not all finished;
 * `still_tied`: the decider left the players of the tie level, so the admin chooses another one (players it placed clear are
 * no longer in the tie); `settled`: the spots of the tie are taken (`chosen`, and for a draw its `seed`).
 */
export interface LastSpotDecider {
  kind: 'play_in' | 'mini_round_robin' | 'draw';
  status: 'waiting' | 'settled' | 'still_tied';
  matchIds: string[];
  seed: number | null;
  chosen: string[] | null;
}

/** BRK-003 AC2: the bracket can be confirmed only when every tie is decided (the seeds and the spots are final). */
export function bracketCanBeConfirmed(view: Pick<QualifiersView, 'status'>): boolean {
  return view.status === 'settled';
}

/** A level rank whose order is still open and needs one recorded draw. */
export interface PendingDraw {
  position: number;
  players: TiedPlayer[];
}

/** Standings stats of one group as `rankGroup` wants them (the same counting as the public standings). */
function statsFor(ids: readonly string[], finished: readonly FinishedMatch[], points: ComputeInput['settings']['points']): GroupPlayerStats[] {
  const rowById = new Map(groupTable(ids, finished, points).map((r) => [r.playerId, r]));
  return ids.map((id) => {
    const r = rowById.get(id)!;
    const h2h: Record<string, { matchesWon: number; matchesLost: number; setsWon: number; setsLost: number; pointsWon: number; pointsLost: number }> = {};
    for (const m of finished) {
      const mine = playerMatchResult(m, id);
      if (!mine) continue;
      const opp = m.player1Id === id ? m.player2Id : m.player1Id;
      const e = h2h[opp] ?? { matchesWon: 0, matchesLost: 0, setsWon: 0, setsLost: 0, pointsWon: 0, pointsLost: 0 };
      e.matchesWon += mine.won ? 1 : 0;
      e.matchesLost += mine.won ? 0 : 1;
      e.setsWon += mine.setsFor;
      e.setsLost += mine.setsAgainst;
      e.pointsWon += mine.pointsFor;
      e.pointsLost += mine.pointsAgainst;
      h2h[opp] = e;
    }
    return {
      playerId: id,
      matchesWon: r.won,
      matchesPlayed: r.played,
      setsWon: r.setsFor,
      setsLost: r.setsAgainst,
      pointsWon: r.pointsFor,
      pointsLost: r.pointsAgainst,
      h2hAgainst: h2h,
    };
  });
}

/**
 * RUL-010 item 4 inside a group: the division's criterion is tried on every tie the group ranking left.
 * What it separates is written into the ranking; what stays level stays a (smaller) tie. Level players are
 * never put in an order: they keep their place in the ranking only as a block marked in `unresolvedTies`.
 */
function settleGroupTies(group: RankedGroup, criterion: TieCriterion): RankedGroup {
  let settled = group;
  for (const tie of group.unresolvedTies) {
    const open: OpenTie = { players: tie.map((playerId) => ({ playerId, groupId: group.groupId })), spots: tie.length };
    const result = applyTieCriterion(open, [group], criterion);
    if (result.ok) settled = orderGroupTie(settled, tie, idRanks([...result.settled, ...result.eliminated]));
  }
  return settled;
}

const idRanks = (ranks: readonly (readonly TiedPlayer[])[]): Ranks => ranks.map((r) => r.map((p) => p.playerId));

/**
 * The whole order of a finished decider, best first, with level players in one rank; null while a match of it has no
 * result, or when its draw does not reproduce. Pure. A draw is drawn again from its seed: the stored `chosen` are the first
 * of the order.
 */
function wholeOrder(entry: StoredDraw, finishedOf: (matchId: string) => FinishedMatch | null, criteria: RankingCriterion[]): readonly (readonly TiedPlayer[])[] | null {
  const all: OpenTie = { players: entry.players, spots: entry.players.length };
  if (entry.decider === 'draw') {
    if (entry.seed === undefined) return null;
    const again = drawTie(all, entry.seed);
    return again.ok && entry.chosen.every((id, i) => again.draw.chosen[i] === id) ? again.settled : null;
  }
  const finished = (entry.matchIds ?? []).map(finishedOf).filter((m): m is FinishedMatch => m !== null);
  if (finished.length === 0 || finished.length < entry.matchIds!.length) return null;
  const result = entry.decider === 'play_in' ? settlePlayIn(all, finished[0]!) : settleMiniRoundRobin(all, finished, criteria);
  return result.ok ? result.settled : null;
}

/**
 * RUL-010 item 5: what a stored record says about the order of a tie inside a group. Pure. A draw is drawn again from
 * its seed; a play-in or mini round-robin is ranked from its finished matches. `ranks` is null while it waits, and one
 * rank when it separated nobody (`still_tied`: the admin chooses again).
 */
function groupTieOutcome(
  entry: StoredDraw,
  players: readonly TiedPlayer[],
  finishedOf: (matchId: string) => FinishedMatch | null,
  criteria: RankingCriterion[],
): { decider: LastSpotDecider; ranks: Ranks | null } | null {
  const open: OpenTie = { players, spots: players.length };
  if (entry.kind === 'seed_order' || entry.decider === 'draw') {
    if (entry.seed === undefined) return null;
    const again = drawTie(open, entry.seed);
    if (!again.ok || again.draw.chosen.join() !== entry.chosen.join()) return null;
    return { decider: { kind: 'draw', status: 'settled', matchIds: [], seed: entry.seed, chosen: null }, ranks: entry.chosen.map((id) => [id]) };
  }
  const kind: LastSpotDecider['kind'] = entry.decider === 'play_in' ? 'play_in' : 'mini_round_robin';
  const matchIds = entry.matchIds ?? [];
  const of = (status: LastSpotDecider['status'], ranks: Ranks | null) => ({ decider: { kind, status, matchIds, seed: null, chosen: null }, ranks });
  const finished = matchIds.map(finishedOf).filter((m): m is FinishedMatch => m !== null);
  if (matchIds.length === 0 || finished.length < matchIds.length) return of('waiting', null);
  const result = kind === 'play_in' ? settlePlayIn(open, finished[0]!) : settleMiniRoundRobin(open, finished, criteria);
  if (!result.ok) return of('waiting', null);
  const ranks = idRanks(result.settled); // every player fits in the spots, so every rank is here
  return of(ranks.length > 1 ? 'settled' : 'still_tied', ranks);
}

/**
 * BRK-003: what a stored decider says about a tie for the last spot. Pure. A draw is drawn again from its seed
 * (a record that does not reproduce is not used, as for the seed draws); a play-in or mini round-robin is
 * settled from its finished matches, and waits while one of them is unfinished. Only the spots matter: level players who
 * are all in or all out (`order_open`) leave none open. `winners` are ranks, best first: a rank of several level players
 * takes its spots together, and their seeds wait for the recorded draw (RUL-010 item 4). When a spot is still open the
 * players placed clear of the level ones keep their place (`winners`) and `next` is the tie that is left.
 * An entry made for more players than the tie has now is one whose result stands (`standingEntry`): the players who left
 * are taken out of its order and the others fill the spots (RUL-010 item 2). A draw is always read so: its whole drawn
 * order counts, also when more spots are open now.
 */
function lastSpotOutcome(
  entry: StoredDraw,
  open: OpenTie,
  finishedOf: (matchId: string) => FinishedMatch | null,
  criteria: RankingCriterion[],
): { decider: LastSpotDecider; winners: TiedPlayer[][]; next: OpenTie | null } | null {
  if (entry.decider === 'draw' || entry.players.length > open.players.length) {
    const order = wholeOrder(entry, finishedOf, criteria);
    const stands = order && settleDecided(order, open);
    if (!stands || !stands.ok) return null;
    const kind: LastSpotDecider['kind'] = entry.decider ?? 'draw';
    const winners = stands.settled.map((rank) => [...rank]);
    const of = (status: LastSpotDecider['status'], chosen: string[] | null) => ({ kind, status, matchIds: entry.matchIds ?? [], seed: entry.seed ?? null, chosen });
    if (stands.stillTied !== null) return { decider: of('still_tied', null), winners, next: stands.stillTied };
    return { decider: of('settled', winners.flat().map((p) => p.playerId)), winners, next: null };
  }
  const kind: LastSpotDecider['kind'] = entry.decider === 'play_in' ? 'play_in' : 'mini_round_robin';
  const ids = entry.matchIds ?? [];
  const waiting = { decider: { kind, status: 'waiting' as const, matchIds: ids, seed: null, chosen: null }, winners: [] as TiedPlayer[][], next: null };
  const results = ids.map(finishedOf);
  if (ids.length === 0 || results.some((r) => r === null)) return waiting;
  const finished = results as FinishedMatch[];
  const settlement = kind === 'play_in' ? settlePlayIn(open, finished[0]!) : settleMiniRoundRobin(open, finished, criteria);
  if (!settlement.ok) return waiting;
  const winners = settlement.settled.map((rank) => [...rank]);
  if (settlement.stillTied !== null) {
    // Level players do not all fit: a spot is still open, and the admin may choose another decider for them.
    return { decider: { kind, status: 'still_tied', matchIds: ids, seed: null, chosen: null }, winners, next: settlement.stillTied };
  }
  return { decider: { kind, status: 'settled', matchIds: ids, seed: null, chosen: winners.flat().map((p) => p.playerId) }, winners, next: null };
}

/**
 * ADM-019 item 4 and its Default (BRK-004 item 7): who the mark passed over, and who moved up. The qualifiers are
 * picked once more from the same groups with no ineligible player (the club flags ignored) and the two results are
 * compared: a club player among those naive qualifiers was skipped, and a real qualifier who is not among them moved
 * up into a spot. Per group they are paired inside the group in ranking order; for a total for the division they are
 * paired across it in the cross-group comparison order the naive and the real pick both list them in, and each pair
 * belongs to the skipped player's group. A skipped player with nobody left to pair has `movedUp` null: the spot stays
 * empty (ADM-018 Default). Pure, and `[]` when no club player plays or the naive pick is not a result the rules accept.
 */
function skippedByGroup(
  ranked: readonly RankedGroup[],
  rule: { mode: 'per_group' | 'total'; count: number },
  realQualifiers: ReadonlyArray<{ playerId: string; groupId: string }>,
  namesOf: (playerId: string) => { name: string; nickname: string | null },
  groupNameOf: (groupId: string) => string,
): SkippedGroupView[] {
  const clubPlayers = new Set(ranked.flatMap((g) => [...(g.ineligible ?? [])]));
  if (clubPlayers.size === 0) return [];
  const naive = selectQualifiers(ranked.map((g) => ({ ...g, ineligible: [] })), rule.mode === 'per_group' ? { perGroup: rule.count } : { total: rule.count });
  if (!naive.ok) return [];
  const naiveIds = new Set(naive.qualifiers.map((q) => q.playerId));
  const skipped = naive.qualifiers.filter((q) => clubPlayers.has(q.playerId));
  const movedUp = realQualifiers.filter((q) => !naiveIds.has(q.playerId));
  if (skipped.length === 0) return [];

  const pairsByGroup = new Map<string, SkippedPair[]>();
  const add = (groupId: string, pair: SkippedPair) => pairsByGroup.set(groupId, [...(pairsByGroup.get(groupId) ?? []), pair]);
  const named = (q: { playerId: string }) => ({ playerId: q.playerId, ...namesOf(q.playerId) });
  if (rule.mode === 'per_group') {
    for (const g of ranked) {
      const order = (q: { playerId: string }) => g.ranking.indexOf(q.playerId);
      const out = skipped.filter((q) => q.groupId === g.groupId).sort((a, b) => order(a) - order(b));
      const up = movedUp.filter((q) => q.groupId === g.groupId).sort((a, b) => order(a) - order(b));
      out.forEach((q, i) => add(g.groupId, { skipped: named(q), movedUp: up[i] ? named(up[i]!) : null }));
    }
  } else {
    skipped.forEach((q, i) => add(q.groupId, { skipped: named(q), movedUp: movedUp[i] ? named(movedUp[i]!) : null }));
  }
  return ranked
    .filter((g) => (pairsByGroup.get(g.groupId) ?? []).length > 0)
    .map((g) => ({ groupId: g.groupId, groupName: groupNameOf(g.groupId), pairs: pairsByGroup.get(g.groupId)! }));
}

/** The finished result of a stored match, by its id (a decider's matches). */
function finishedDeciders(input: ComputeInput, gamesByMatch: ReadonlyMap<string, GameRow[]>): (id: string) => FinishedMatch | null {
  const byId = new Map(input.deciderMatches.map((m) => [m.id, toFinishedMatch(m, gamesByMatch.get(m.id) ?? [])]));
  return (id) => byId.get(id) ?? null;
}

function gamesOf(input: ComputeInput): Map<string, GameRow[]> {
  const byMatch = new Map<string, GameRow[]>();
  for (const g of input.games) byMatch.set(g.matchId, [...(byMatch.get(g.matchId) ?? []), g]);
  return byMatch;
}

/**
 * The locked groups with players, each ranked by its own results (RUL-008), then by the division's criterion on what stays
 * level (RUL-010 item 4), among the eligible players alone too (item 5). The only decider applied here is one that a player
 * has left since it finished (`standing`, item 2), because it comes before the second try of the criterion.
 */
function rankGroups(
  input: ComputeInput,
  gamesByMatch: ReadonlyMap<string, GameRow[]>,
  standing: (players: readonly TiedPlayer[], leftLevel: boolean) => Ranks | null,
): RankedGroup[] {
  const { division, settings } = input;
  const ranked: RankedGroup[] = [];
  for (const g of input.groups.filter((x) => x.locked).sort((a, b) => byText(a.id, b.id))) {
    const inThis = input.members.filter((m) => m.groupId === g.id);
    const members = inThis.map((m) => m.playerId).sort(byText);
    if (members.length === 0) continue;
    const inGroup = new Set(members);
    const finished: FinishedMatch[] = [];
    for (const m of input.matches) {
      if (m.groupId !== g.id) continue;
      const fm = toFinishedMatch(m, gamesByMatch.get(m.id) ?? []);
      if (fm && inGroup.has(fm.player1Id) && inGroup.has(fm.player2Id)) finished.push(fm);
    }
    // RUL-008 item 5: the same ranking as the public table (`settings.criteria` is always the full order, item 2 Default), so the
    // division's criterion below (RUL-010 item 4) is tried only on players already level on set and point difference and
    // head-to-head; in practice it separates no one more, and the table and the cut line agree.
    const result = rankGroup(statsFor(members, finished, settings.points), settings.criteria);
    // BRK-002 Default: a withdrawn player takes no qualifying place (the next one moves up) but still counts for
    // the size of the group and for who is last-placed; every result against him, walkovers included, stands.
    const withdrawn = inThis.filter((m) => m.status === 'withdrawn').map((m) => m.playerId);
    // RUL-009 item 4 (ADM-018): a club player keeps their place in the ranking and takes no qualifying place either.
    const ineligible = inThis.filter((m) => m.clubPlayer === true && m.status !== 'withdrawn').map((m) => m.playerId);
    const settled = settleGroupTies({ groupId: g.id, ranking: result.ranking, matches: finished, unresolvedTies: result.tiedGroups, withdrawn, ineligible }, division.tieDecider);
    ranked.push(eligibleTiesOnly(settled, division.tieDecider, standing));
  }
  return ranked;
}

/**
 * RUL-010 item 2 (#1622): who leaves the tie of a finished decider in use now when `playerId` withdraws or gets a club mark:
 * the player, and in a tie between groups also the player of their group who moves up behind them. Call it before the change.
 */
export function departuresOf(input: ComputeInput, playerId: string): Departure[] {
  const groupId = input.members.find((m) => m.playerId === playerId)?.groupId;
  const read = readStoredDraws(input.division.tieDraw);
  if (groupId === undefined || !read.ok) return [];
  const used = computeQualifiers(input).deciders.filter((d) => d.status !== 'waiting');
  const { consulted, ranked } = applyRecords(input, gamesOf(input));
  const consultedIds = new Set([...consulted].map(deciderId));
  const ranking = ranked.find((g) => g.groupId === groupId)?.ranking ?? [];
  const isUsed = (d: StoredDraw) => consultedIds.has(deciderId(d)) || used.some((u) => (d.matchIds?.length ? u.matchIds[0] === d.matchIds[0] : u.kind === 'draw' && u.seed === d.seed));
  return read.draws
    .filter((d) => d.kind === 'tie_decider' && isUsed(d))
    .flatMap((d) => {
      const between = d.players.some((p) => p.groupId !== groupId);
      const movesUp = (id: string) => between && ranking.indexOf(playerId) < ranking.indexOf(id);
      return d.players
        .filter((p) => p.groupId === groupId && (p.playerId === playerId || movesUp(p.playerId)))
        .map((p) => ({ decider: deciderId(d), playerId: p.playerId, because: playerId }));
    });
}

/** The groups ranked, with the recorded orders of the ties inside them (RUL-010 item 5), and what each decider settled. */
function applyRecords(input: ComputeInput, gamesByMatch: ReadonlyMap<string, GameRow[]>) {
  const read = readStoredDraws(input.division.tieDraw);
  const records: { draws: StoredDraw[]; departures: readonly Departure[] } = read.ok ? read : { draws: [], departures: [] };
  const { draws } = records;
  const finishedOf = finishedDeciders(input, gamesByMatch);
  // A record is looked up by its players, so it stays valid when only the cut moves.
  const outcomeOf = (kind: StoredDraw['kind'], players: readonly TiedPlayer[]) => {
    const entry = groupTieEntry(draws, kind, players);
    return entry ? groupTieOutcome(entry, players, finishedOf, input.settings.criteria) : null;
  };
  const decided: Array<{ players: readonly TiedPlayer[]; decider: LastSpotDecider }> = [];
  /** Finished deciders looked at, also those that leave the players of the tie level. */
  const consulted = new Set<StoredDraw>();
  /** Of the decider for exactly these players and one that stands (item 2), the one chosen last: `draws` is in that order. */
  const newest = (own: StoredDraw | undefined, stands: StoredDraw | undefined) =>
    own && stands ? (draws.indexOf(own) > draws.indexOf(stands) ? own : stands) : (own ?? stands);
  const standing = (players: readonly TiedPlayer[], leftLevel: boolean): Ranks | null => {
    const own = groupTieEntry(draws, 'tie_decider', players);
    const level: Ranks = [players.map((p) => p.playerId)];
    const entry = standingEntry(records, null, players);
    const order = entry ? wholeOrder(entry, finishedOf, input.settings.criteria) : null;
    const stands = order && settleDecided(order, { players, spots: players.length });
    if (entry && stands?.ok) consulted.add(entry);
    // An earlier decider left them level and this one was chosen for them: they stay a tie, and it is applied below.
    if (own && (leftLevel || stands?.ok) && newest(own, entry) === own) return level;
    if (!stands || !stands.ok || stands.settled.length < 2) return null;
    decided.push({ players, decider: { kind: entry!.decider!, status: 'settled', matchIds: entry!.matchIds ?? [], seed: entry!.seed ?? null, chosen: null } });
    return idRanks(stands.settled);
  };
  const ranked = rankGroups(input, gamesByMatch, standing).map((group) =>
    applyDecidedOrders(group, (players) => {
      const byAdmin = outcomeOf('tie_decider', players);
      if (byAdmin && byAdmin.decider.status !== 'waiting') consulted.add(groupTieEntry(draws, 'tie_decider', players)!);
      if (byAdmin?.decider.status === 'settled') {
        decided.push({ players, decider: byAdmin.decider });
        return byAdmin.ranks;
      }
      return outcomeOf('seed_order', players)?.ranks ?? null;
    }),
  );
  /** The decider of a tie between groups. */
  const lastSpotEntry = (position: number, players: readonly TiedPlayer[]): StoredDraw | undefined =>
    newest(deciderEntry(draws, position, players), standingEntry(records, position, players));
  return { draws, finishedOf, outcomeOf, lastSpotEntry, decided, consulted, ranked };
}

/**
 * RUL-010 item 5: how the group table lists players who share a position. `rankOf` is every player's rank once the recorded
 * orders are applied (players still level share one); `decided` holds the players a decider ordered. Both are empty while
 * the division has no record.
 */
export function recordedOrder(input: ComputeInput): { rankOf: ReadonlyMap<string, number>; decided: ReadonlySet<string> } {
  const rankOf = new Map<string, number>();
  const read = readStoredDraws(input.division.tieDraw);
  if (!read.ok || read.draws.length === 0) return { rankOf, decided: new Set() };
  const gamesByMatch = gamesOf(input);
  const { ranked, decided } = applyRecords(input, gamesByMatch);
  for (const group of ranked) {
    for (const id of group.ranking) {
      const level = group.unresolvedTies.find((t) => t.includes(id)) ?? [id];
      rankOf.set(id, Math.min(...level.map((x) => group.ranking.indexOf(x))));
    }
  }
  return { rankOf, decided: new Set(decided.flatMap((d) => d.players.map((p) => p.playerId))) };
}

/**
 * BRK-002 AC1: the qualifiers, their seeds, the cut line and the ties still to be decided, from one read
 * of a division's group stage. Only the rules package decides (RUL-008, RUL-009, RUL-010); this builds its
 * input and reads its output. Pure: no queries, no clock, no randomness.
 *
 * `deciders`: every decider the answer rests on, those of an earlier round of the same tie included (RUL-010 item 2); the
 * view shows only the latest one of the last spot.
 */
export function computeQualifiers(input: ComputeInput): { view: QualifiersView; pending: PendingDraw[]; deciders: LastSpotDecider[] } {
  const { division, settings } = input;
  const { rule, everyone } = advancingRule(input);
  const groupName = new Map(input.groups.map((g) => [g.id, g.name]));
  const locked = input.groups.filter((g) => g.locked).sort((a, b) => byText(a.id, b.id));
  const lockedIds = new Set(locked.map((g) => g.id));

  const memberInfo = new Map(input.members.map((m) => [m.playerId, m]));
  const refOf = (groupId: string, playerId: string): PlayerRef => {
    const m = memberInfo.get(playerId);
    return { playerId, name: m?.name ?? '', nickname: m?.nickname ?? null, groupId, groupName: groupName.get(groupId) ?? '', withdrawn: m?.status === 'withdrawn' };
  };
  const refsOf = (players: readonly TiedPlayer[]) => players.map((p) => refOf(p.groupId, p.playerId));

  const gamesByMatch = gamesOf(input);

  const groupMatches = input.matches.filter((m) => m.groupId !== null && lockedIds.has(m.groupId));
  const unfinishedMatches = groupMatches.filter((m) => UNFINISHED.has(m.status)).length;

  const confirmed = isConfirmed(division.stage);
  const emptyView = (status: QualifiersStatus): QualifiersView => ({
    divisionId: division.id, rule, everyone, criterion: division.tieDecider, status, complete: status === 'confirmed', unfinishedMatches,
    qualifiersFinal: false, seedsFinal: false, qualifiers: [],
    cutLine: { total: 0, groups: [] }, seedTies: [], groupTies: [], settledGroupTies: [], drawPending: false, lastSpotTie: null, skipped: [],
  });
  if (confirmed) {
    // After the confirmation the result is the bracket's: a recomputed list would let a withdrawn player's place move.
    return { pending: [], deciders: [], view: emptyView('confirmed') };
  }
  // RUL-010 item 5: a recorded order of a tie inside a group is written into its ranking first, so the qualifiers below
  // are computed from it.
  const { draws: storedDraws, finishedOf, outcomeOf, lastSpotEntry, decided, ranked } = applyRecords(input, gamesByMatch);

  const complete = ranked.length > 0 && unfinishedMatches === 0;
  if (ranked.length === 0) return { pending: [], deciders: [], view: emptyView('no_groups') };

  // RUL-010 item 4 (#1525): with one group and a bracket a tie whose players all go through only needs the seed draw.
  const oneGroupBracket = input.groups.length === 1 && !skipsBracketOf(input);
  const pickRule = rule.mode === 'per_group' ? { perGroup: rule.count } : { total: rule.count };
  const picked = selectQualifiers(ranked, pickRule, { oneGroupBracket });
  if (!picked.ok) throw new AppError(500, ERROR_CODES.INTERNAL_ERROR);
  const cut = cutPositions(ranked, pickRule);
  const openGroupTies = picked.groupTies.map((t) => ({ ...t, ...groupTieSide(t, cut) }));
  const acrossTies = openGroupTies.filter((t) => t.side === 'across');
  const drawnTies = openGroupTies.filter((t) => t.side !== 'across');

  // Seeds between level players: the criterion first (between groups it cannot separate players who have not met, they
  // are already level on sets and points), then the recorded draw, never list order. In one group
  // it was tried above on the whole tie; a club or withdrawn player who left the tie since can let it separate the rest.
  // They wait only for the ties inside groups, which change who is compared; the last spot comes after them in the seeds,
  // so a tie for it, open or decided, does not hold them up.
  const canDrawSeeds = complete && (openGroupTies.length === 0 || ranked.length === 1);
  const draws = canDrawSeeds ? storedDraws : [];
  const seedOf = new Map<string, { seed: number; seedTo: number; final: boolean }>();
  // RUL-010 item 5: level group-mates who all go through, or whose order below the cut the comparison needs, are drawn
  // first; ties between groups wait for them, because the order inside a group changes who is compared.
  const pending: PendingDraw[] = complete
    ? drawnTies.map((t) => ({ position: t.positionFrom, players: t.players.map((playerId) => ({ playerId, groupId: t.groupId })) }))
    : [];
  const seedTies: QualifiersView['seedTies'] = [];
  const lastSpotDeciders: LastSpotDecider[] = [];
  // RUL-010 item 2: everyone who is left in a decided tie goes through, so its order gives their seeds, and that of a later
  // decider the seeds of the players it left level.
  const decidedSeeds = (position: number, rank: readonly TiedPlayer[]): (readonly TiedPlayer[])[] => {
    const entry = rank.length > 1 ? lastSpotEntry(position, rank) : undefined;
    const outcome = entry ? lastSpotOutcome(entry, { players: rank, spots: rank.length, position }, finishedOf, settings.criteria) : null;
    if (!outcome || outcome.decider.status === 'waiting') return [rank];
    lastSpotDeciders.push(outcome.decider);
    if (outcome.winners.length < 2) return [rank];
    return outcome.winners.flatMap((r) => decidedSeeds(position, r));
  };
  for (const tie of picked.ties) {
    const tied = applyTieCriterion({ players: tie.players, spots: tie.players.length, position: tie.position }, ranked, division.tieDecider);
    const ranks = (tied.ok ? [...tied.settled, ...tied.eliminated] : [tie.players]).flatMap((rank) => decidedSeeds(tie.position, rank));
    let next = tie.seedFrom;
    const viewRanks: QualifiersView['seedTies'][number]['ranks'] = [];
    for (const rank of ranks) {
      if (rank.length === 1) {
        seedOf.set(rank[0].playerId, { seed: next, seedTo: next, final: true });
        viewRanks.push({ players: refsOf(rank), drawn: false });
      } else {
        const order = drawnOrder(draws, tie.position, rank);
        if (order) {
          const byId = new Map(rank.map((p) => [p.playerId, p]));
          order.forEach((id, i) => seedOf.set(id, { seed: next + i, seedTo: next + i, final: true }));
          viewRanks.push({ players: refsOf(order.map((id) => byId.get(id)!)), drawn: true });
        } else {
          for (const p of rank) seedOf.set(p.playerId, { seed: next, seedTo: next + rank.length - 1, final: false });
          viewRanks.push({ players: refsOf(rank), drawn: false });
          if (canDrawSeeds) pending.push({ position: tie.position, players: [...rank] });
        }
      }
      next += rank.length;
    }
    seedTies.push({ position: tie.position, seedFrom: tie.seedFrom, seedTo: tie.seedTo, ranks: viewRanks });
  }

  for (const t of drawnTies) {
    // Level group-mates share the range of their provisional seeds until the draw.
    const seeds = picked.qualifiers.filter((q) => t.players.includes(q.playerId)).map((q) => q.seed);
    for (const id of t.players) seedOf.set(id, { seed: Math.min(...seeds), seedTo: Math.max(...seeds), final: false });
  }
  const held = new Set(acrossTies.flatMap((t) => t.players));
  const qualifierViews: QualifierView[] = picked.qualifiers
    .filter((q) => !held.has(q.playerId))
    .map((q) => {
      const s = seedOf.get(q.playerId) ?? { seed: q.seed, seedTo: q.seed, final: true };
      return { ...refOf(q.groupId, q.playerId), seed: s.seed, seedTo: s.seedTo, seedFinal: s.final, position: q.position };
    })
    .sort((a, b) => a.seed - b.seed); // stable: level players keep the rules' group-id listing, which ranks nobody

  let lastSpotTie: QualifiersView['lastSpotTie'] = null;
  // BRK-003: a decider has settled every open spot.
  let lastSpotDecided = false;
  if (picked.status === 'ties_to_settle' && picked.lastSpotTie) {
    const t = picked.lastSpotTie;
    const r = applyTieCriterion({ players: t.players, spots: t.spots, position: t.position }, ranked, division.tieDecider);
    let criterion: TieCriterionView | null = null;
    let decider: LastSpotDecider | null = null;
    // Players a decider placed clear within the spots, best first, and the tie that is left to decide (RUL-010 item 4).
    const placed: TiedPlayer[][] = [];
    let lastWinners: TiedPlayer[] = [];
    let open: OpenTie = { players: t.players, spots: t.spots, position: t.position };
    if (r.ok) {
      // The sizes of the ranks are checked as the header of tieDecider.ts asks: level players may hide in
      // `settled` or `eliminated` next to `stillTied`.
      const otherLevelRanks = [...r.settled, ...r.eliminated].some((rank) => rank.length > 1);
      criterion = {
        status: r.status,
        stillTied: r.stillTied ? { players: refsOf(r.stillTied.players), spots: r.stillTied.spots } : null,
        otherLevelRanks,
      };
      // A decider is for the players the criterion left level, and only while every other tie is held (RUL-010 item 1).
      if (r.status === 'still_tied' && r.stillTied && r.stillTied.players.length === t.players.length && picked.groupTies.length === 0) {
        // Each decider is recorded for its own players, so the one for the players still level is found by them. Every
        // round has fewer players than the one before; a decider that separated nobody ends it and is chosen again.
        for (let next: OpenTie | null = open; next !== null; ) {
          open = next;
          next = null;
          const entry = lastSpotEntry(t.position, open.players);
          const outcome = entry ? lastSpotOutcome(entry, open, finishedOf, settings.criteria) : null;
          if (!outcome) break; // the decider that left these players level stays shown until another is chosen
          decider = outcome.decider;
          lastSpotDeciders.push(decider);
          placed.push(...outcome.winners);
          if (decider.status === 'settled') {
            lastSpotDecided = true;
            lastWinners = outcome.winners.flat();
          } else if (outcome.next && outcome.next.players.length < open.players.length) next = outcome.next;
        }
        criterion.stillTied = { players: refsOf(open.players), spots: open.spots };
      }
    }
    // The placed players take the open spots, after the qualifiers already in; their seeds follow theirs. Level ones share
    // the range of their seeds until the recorded draw orders them (RUL-010 item 4).
    for (const rank of placed) {
      const from = qualifierViews.length + 1;
      const order = rank.length === 1 ? [rank[0]!.playerId] : drawnOrder(draws, t.position, rank);
      if (!order && canDrawSeeds) pending.push({ position: t.position, players: rank });
      const inOrder = order ? order.map((id) => rank.find((p) => p.playerId === id)!) : rank;
      inOrder.forEach((p, i) => {
        const seeds = order ? { seed: from + i, seedTo: from + i } : { seed: from, seedTo: from + rank.length - 1 };
        qualifierViews.push({ ...refOf(p.groupId, p.playerId), ...seeds, seedFinal: order !== null, position: t.position });
      });
    }
    if (decider && lastSpotDecided) {
      const chosen = qualifierViews.map((q) => q.playerId).filter((id) => lastWinners.some((p) => p.playerId === id)); // in seed order
      decider = { ...decider, chosen };
    }
    lastSpotTie = { position: t.position, spots: open.spots, players: refsOf(open.players), criterion, decider };
  }
  const groupTies: QualifiersView['groupTies'] = openGroupTies.map((t) => ({
    groupId: t.groupId,
    groupName: groupName.get(t.groupId) ?? '',
    players: t.players.map((id) => refOf(t.groupId, id)),
    positionFrom: t.positionFrom,
    positionTo: t.positionTo,
    spots: t.spots,
    heldBack: t.side === 'across',
    decider: t.side === 'across' ? (outcomeOf('tie_decider', t.players.map((playerId) => ({ playerId, groupId: t.groupId })))?.decider ?? null) : null,
  }));
  const through = new Set(qualifierViews.map((q) => q.playerId));
  const settledGroupTies: QualifiersView['settledGroupTies'] = decided.map(({ players, decider }) => {
    const groupId = players[0]!.groupId;
    const ranking = ranked.find((g) => g.groupId === groupId)!.ranking;
    const inOrder = ranking.filter((id) => players.some((p) => p.playerId === id));
    return { groupId, groupName: groupName.get(groupId) ?? '', players: inOrder.map((id) => refOf(groupId, id)), decider: { ...decider, chosen: inOrder.filter((id) => through.has(id)) } };
  });

  // The cut line: per group how many places qualify, and how many players of the group wait on a tie.
  const undecidedBy = new Map<string, number>();
  const bump = (groupId: string, n: number) => undecidedBy.set(groupId, (undecidedBy.get(groupId) ?? 0) + n);
  if (lastSpotTie && !lastSpotDecided) for (const p of lastSpotTie.players) bump(p.groupId, 1);
  for (const t of groupTies) if (t.heldBack) bump(t.groupId, t.players.length);
  const qualifiedBy = new Map<string, number>();
  for (const q of qualifierViews) qualifiedBy.set(q.groupId, (qualifiedBy.get(q.groupId) ?? 0) + 1);
  const cutGroups = ranked.map((g) => ({
    groupId: g.groupId,
    groupName: groupName.get(g.groupId) ?? '',
    size: g.ranking.length,
    qualifying: qualifiedBy.get(g.groupId) ?? 0,
    undecided: undecidedBy.get(g.groupId) ?? 0,
  }));

  // A draw above the cut changes only seeds; one below it can still change the comparison for a total.
  const onlySeedsOpen = picked.lastSpotTie === null && acrossTies.length === 0 && !(rule.mode === 'total' && drawnTies.some((t) => t.side === 'below'));
  const rulesFinal = onlySeedsOpen || lastSpotDecided;
  let status: QualifiersStatus;
  if (!complete) status = 'provisional';
  else if (!rulesFinal) status = 'ties_to_settle';
  else status = pending.length > 0 ? 'seed_draw_pending' : 'settled';

  return {
    pending,
    deciders: [...lastSpotDeciders, ...[...groupTies, ...settledGroupTies].flatMap((t) => (t.decider ? [t.decider] : []))],
    view: {
      divisionId: division.id, rule, everyone, criterion: division.tieDecider, status, complete, unfinishedMatches,
      qualifiersFinal: complete && rulesFinal,
      seedsFinal: status === 'settled',
      qualifiers: qualifierViews,
      cutLine: { total: qualifierViews.length, groups: cutGroups },
      seedTies, groupTies, settledGroupTies, drawPending: pending.length > 0, lastSpotTie,
      // ADM-019 item 4: admin only; the public cut line (public/cut-line.ts) copies named fields and never this one.
      skipped: skippedByGroup(ranked, rule, qualifierViews, (id) => ({ name: memberInfo.get(id)?.name ?? '', nickname: memberInfo.get(id)?.nickname ?? null }), (id) => groupName.get(id) ?? ''),
    },
  };
}

/**
 * SCO-012 item 3, ADM-006 item 2 (#415): one group's ranking, best first, from the same stored results and settings the
 * qualifiers use (RUL-007, RUL-008). Read only; used by the knock-on preview to show how a result change moves a group.
 */
export function groupRanking(input: ComputeInput, groupId: string): string[] {
  const members = input.members.filter((m) => m.groupId === groupId).map((m) => m.playerId).sort(byText);
  if (members.length === 0) return [];
  const inGroup = new Set(members);
  const gamesByMatch = new Map<string, GameRow[]>();
  for (const g of input.games) gamesByMatch.set(g.matchId, [...(gamesByMatch.get(g.matchId) ?? []), g]);
  const finished: FinishedMatch[] = [];
  for (const m of input.matches) {
    if (m.groupId !== groupId) continue;
    const fm = toFinishedMatch(m, gamesByMatch.get(m.id) ?? []);
    if (fm && inGroup.has(fm.player1Id) && inGroup.has(fm.player2Id)) finished.push(fm);
  }
  return [...rankGroup(statsFor(members, finished, input.settings.points), input.settings.criteria).ranking];
}
