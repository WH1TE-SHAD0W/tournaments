import {
  applyTieCriterion,
  drawTie,
  groupTable,
  oneGroupAdvancing,
  playerMatchResult,
  qualifiers as selectQualifiers,
  settleMiniRoundRobin,
  settlePlayIn,
  rankGroup,
  skipsBracket,
  type FinishedMatch,
  type GroupPlayerStats,
  type OneGroupPlayoff,
  type OpenTie,
  type RankedGroup,
  type RankingCriterion,
  type TieCriterion,
  type TiedPlayer,
} from '@tournaments/rules';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
// A pure helper (no queries) that turns stored matches and sets into the rules package's `FinishedMatch`,
// shared with the public standings so that both count a walkover and a retirement the same way.
import { toFinishedMatch, type GameRow, type MatchRow } from '../public/results.js';
import { deciderEntry, drawnOrder, readStoredDraws } from './drawStore.js';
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
    qualified: number;
    heldBack: boolean;
  }>;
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
 * `still_tied`: the decider did not separate them, so the admin chooses another one; `settled`: the spot is
 * taken (`chosen` for a draw, with its `seed`).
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
  let ranking = [...group.ranking];
  const remaining: string[][] = [];
  for (const tie of group.unresolvedTies) {
    const at = tie.map((id) => ranking.indexOf(id)).sort((x, y) => x - y);
    const from = at[0];
    const open: OpenTie = { players: tie.map((playerId) => ({ playerId, groupId: group.groupId })), spots: tie.length };
    const result = applyTieCriterion(open, [group], criterion);
    if (!result.ok) {
      remaining.push([...tie]);
      continue;
    }
    const ranks = [...result.settled, ...result.eliminated];
    const flat = ranks.flatMap((r) => r.map((p) => p.playerId));
    ranking = [...ranking.slice(0, from), ...flat, ...ranking.slice(from + flat.length)];
    for (const r of ranks) if (r.length > 1) remaining.push(r.map((p) => p.playerId));
  }
  return { ...group, ranking, unresolvedTies: remaining };
}

/**
 * BRK-003: what a stored decider says about a tie for the last spot. Pure. A draw is drawn again from its seed
 * (a record that does not reproduce is not used, as for the seed draws); a play-in or mini round-robin is
 * settled from its finished matches, and waits while one of them is unfinished.
 */
function lastSpotOutcome(
  entry: StoredDraw,
  open: OpenTie,
  finishedOf: (matchId: string) => FinishedMatch | null,
  criteria: RankingCriterion[],
): { decider: LastSpotDecider; winners: TiedPlayer[] } | null {
  const byId = new Map(open.players.map((p) => [p.playerId, p]));
  if (entry.decider === 'draw') {
    if (entry.seed === undefined) return null;
    const again = drawTie(open, entry.seed);
    if (!again.ok || again.draw.chosen.length !== entry.chosen.length || again.draw.chosen.some((id, i) => id !== entry.chosen[i])) return null;
    const winners = entry.chosen.map((id) => byId.get(id)).filter((p): p is TiedPlayer => p !== undefined);
    return { decider: { kind: 'draw', status: 'settled', matchIds: [], seed: entry.seed, chosen: [...entry.chosen] }, winners };
  }
  const kind: LastSpotDecider['kind'] = entry.decider === 'play_in' ? 'play_in' : 'mini_round_robin';
  const ids = entry.matchIds ?? [];
  const waiting = { decider: { kind, status: 'waiting' as const, matchIds: ids, seed: null, chosen: null }, winners: [] as TiedPlayer[] };
  const results = ids.map(finishedOf);
  if (ids.length === 0 || results.some((r) => r === null)) return waiting;
  const finished = results as FinishedMatch[];
  const settlement = kind === 'play_in' ? settlePlayIn(open, finished[0]!) : settleMiniRoundRobin(open, finished, criteria);
  if (!settlement.ok) return waiting;
  if (settlement.status !== 'settled') {
    // Still level (or the order is open): the spot is not taken, and the admin may choose another decider.
    return { decider: { kind, status: 'still_tied', matchIds: ids, seed: null, chosen: null }, winners: [] };
  }
  const winners = settlement.settled.flat().slice(0, open.spots).map((p) => byId.get(p.playerId)).filter((p): p is TiedPlayer => p !== undefined);
  return { decider: { kind, status: 'settled', matchIds: ids, seed: null, chosen: winners.map((p) => p.playerId) }, winners };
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

/**
 * BRK-002 AC1: the qualifiers, their seeds, the cut line and the ties still to be decided, from one read
 * of a division's group stage. Only the rules package decides (RUL-008, RUL-009, RUL-010); this builds its
 * input and reads its output. Pure: no queries, no clock, no randomness.
 */
export function computeQualifiers(input: ComputeInput): { view: QualifiersView; pending: PendingDraw[] } {
  const { division, settings } = input;
  const { rule, everyone } = advancingRule(input);
  const groupName = new Map(input.groups.map((g) => [g.id, g.name]));
  const locked = input.groups.filter((g) => g.locked).sort((a, b) => byText(a.id, b.id));
  const lockedIds = new Set(locked.map((g) => g.id));

  const membersByGroup = new Map<string, ComputeInput['members'][number][]>();
  for (const m of input.members) {
    if (!lockedIds.has(m.groupId)) continue;
    const list = membersByGroup.get(m.groupId) ?? [];
    list.push(m);
    membersByGroup.set(m.groupId, list);
  }
  const memberInfo = new Map(input.members.map((m) => [m.playerId, m]));
  const refOf = (groupId: string, playerId: string): PlayerRef => {
    const m = memberInfo.get(playerId);
    return { playerId, name: m?.name ?? '', nickname: m?.nickname ?? null, groupId, groupName: groupName.get(groupId) ?? '', withdrawn: m?.status === 'withdrawn' };
  };
  const refsOf = (players: readonly TiedPlayer[]) => players.map((p) => refOf(p.groupId, p.playerId));

  const gamesByMatch = new Map<string, GameRow[]>();
  for (const g of input.games) gamesByMatch.set(g.matchId, [...(gamesByMatch.get(g.matchId) ?? []), g]);

  const groupMatches = input.matches.filter((m) => m.groupId !== null && lockedIds.has(m.groupId));
  const unfinishedMatches = groupMatches.filter((m) => UNFINISHED.has(m.status)).length;

  const confirmed = isConfirmed(division.stage);
  const emptyView = (status: QualifiersStatus): QualifiersView => ({
    divisionId: division.id, rule, everyone, criterion: division.tieDecider, status, complete: status === 'confirmed', unfinishedMatches,
    qualifiersFinal: false, seedsFinal: false, qualifiers: [],
    cutLine: { total: 0, groups: [] }, seedTies: [], groupTies: [], lastSpotTie: null, skipped: [],
  });
  const ranked: RankedGroup[] = [];
  if (confirmed) {
    // After the confirmation the result is the bracket's: a recomputed list would let a withdrawn player's place move.
    return { pending: [], view: emptyView('confirmed') };
  }
  for (const g of locked) {
    const members = (membersByGroup.get(g.id) ?? []).map((m) => m.playerId).sort(byText);
    if (members.length === 0) continue;
    const inGroup = new Set(members);
    const finished: FinishedMatch[] = [];
    for (const m of groupMatches) {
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
    const out = members.filter((id) => memberInfo.get(id)?.status === 'withdrawn');
    // RUL-009 item 4 (ADM-018): a club player keeps their place in the ranking and takes no qualifying place either.
    const ineligible = members.filter((id) => memberInfo.get(id)?.clubPlayer === true && memberInfo.get(id)?.status !== 'withdrawn');
    ranked.push(settleGroupTies({ groupId: g.id, ranking: result.ranking, matches: finished, unresolvedTies: result.tiedGroups, withdrawn: out, ineligible }, division.tieDecider));
  }

  const complete = ranked.length > 0 && unfinishedMatches === 0;
  if (ranked.length === 0) return { pending: [], view: emptyView('no_groups') };

  // RUL-010 item 4 (#1525): with one group and a bracket a tie whose players all go through only needs the seed draw.
  const oneGroupBracket = input.groups.length === 1 && !skipsBracketOf(input);
  const picked = selectQualifiers(ranked, rule.mode === 'per_group' ? { perGroup: rule.count } : { total: rule.count }, { oneGroupBracket });
  if (!picked.ok) throw new AppError(500, ERROR_CODES.INTERNAL_ERROR);

  // Seeds between level players: the criterion first (between groups it cannot separate players who have not met, they
  // are already level on sets and points), then the recorded draw, never list order. In one group it was tried above.
  const stored = complete && picked.status === 'seed_ties' ? readStoredDraws(division.tieDraw) : null;
  const draws = stored?.ok ? stored.draws : [];
  const seedOf = new Map<string, { seed: number; seedTo: number; final: boolean }>();
  const pending: PendingDraw[] = [];
  const seedTies: QualifiersView['seedTies'] = [];
  for (const tie of picked.ties) {
    const tied = applyTieCriterion({ players: tie.players, spots: tie.players.length, position: tie.position }, ranked, division.tieDecider);
    const inOneGroup = tie.players.every((p) => p.groupId === tie.players[0]!.groupId);
    const ranks = tied.ok && !inOneGroup ? [...tied.settled, ...tied.eliminated] : [tie.players];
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
          if (picked.status === 'seed_ties' && complete) pending.push({ position: tie.position, players: [...rank] });
        }
      }
      next += rank.length;
    }
    seedTies.push({ position: tie.position, seedFrom: tie.seedFrom, seedTo: tie.seedTo, ranks: viewRanks });
  }

  const qualifierViews: QualifierView[] = picked.qualifiers
    .map((q) => {
      const s = seedOf.get(q.playerId) ?? { seed: q.seed, seedTo: q.seed, final: true };
      return { ...refOf(q.groupId, q.playerId), seed: s.seed, seedTo: s.seedTo, seedFinal: s.final, position: q.position };
    })
    .sort((a, b) => a.seed - b.seed); // stable: level players keep the rules' group-id listing, which ranks nobody

  let lastSpotTie: QualifiersView['lastSpotTie'] = null;
  // BRK-003: the players a decider has settled for the open spots (empty until it does, and while a tie is held back).
  let decidedWinners: TiedPlayer[] = [];
  const deciderRead = readStoredDraws(division.tieDraw);
  const storedDeciders = deciderRead.ok ? deciderRead.draws : [];
  const deciderFinished = new Map(input.deciderMatches.map((m) => [m.id, toFinishedMatch(m, gamesByMatch.get(m.id) ?? [])]));
  if (picked.status === 'ties_to_settle' && picked.lastSpotTie) {
    const t = picked.lastSpotTie;
    const r = applyTieCriterion({ players: t.players, spots: t.spots, position: t.position }, ranked, division.tieDecider);
    let criterion: TieCriterionView | null = null;
    let decider: LastSpotDecider | null = null;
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
        const open: OpenTie = { players: r.stillTied.players, spots: r.stillTied.spots, position: t.position };
        const entry = deciderEntry(storedDeciders, t.position, r.stillTied.players);
        const outcome = entry ? lastSpotOutcome(entry, open, (id) => deciderFinished.get(id) ?? null, settings.criteria) : null;
        if (outcome) {
          decider = outcome.decider;
          decidedWinners = outcome.winners;
        }
      }
    }
    lastSpotTie = { position: t.position, spots: t.spots, players: refsOf(t.players), criterion, decider };
    if (decidedWinners.length > 0 && decidedWinners.length === t.spots) {
      // The winners take the open spots, after the qualifiers already in; their seeds follow theirs.
      const base = qualifierViews.length;
      decidedWinners.forEach((p, i) => {
        qualifierViews.push({ ...refOf(p.groupId, p.playerId), seed: base + i + 1, seedTo: base + i + 1, seedFinal: true, position: t.position });
      });
    } else {
      decidedWinners = [];
    }
  }
  const groupTies = picked.status === 'ties_to_settle'
    ? picked.groupTies.map((t) => ({
        groupId: t.groupId,
        groupName: groupName.get(t.groupId) ?? '',
        players: t.players.map((id) => refOf(t.groupId, id)),
        positionFrom: t.positionFrom,
        positionTo: t.positionTo,
        qualified: t.qualified,
        heldBack: t.heldBack,
      }))
    : [];

  // The cut line: per group how many places qualify, and how many players of the group wait on a tie.
  const undecidedBy = new Map<string, number>();
  const bump = (groupId: string, n: number) => undecidedBy.set(groupId, (undecidedBy.get(groupId) ?? 0) + n);
  if (lastSpotTie && decidedWinners.length === 0) for (const p of lastSpotTie.players) bump(p.groupId, 1);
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

  const rulesFinal = picked.status === 'settled' || picked.status === 'seed_ties' || decidedWinners.length > 0;
  let status: QualifiersStatus;
  if (!complete) status = 'provisional';
  else if (!rulesFinal) status = 'ties_to_settle';
  else status = pending.length > 0 ? 'seed_draw_pending' : 'settled';

  return {
    pending: status === 'seed_draw_pending' ? pending : [],
    view: {
      divisionId: division.id, rule, everyone, criterion: division.tieDecider, status, complete, unfinishedMatches,
      qualifiersFinal: complete && rulesFinal,
      seedsFinal: status === 'settled',
      qualifiers: qualifierViews,
      cutLine: { total: qualifierViews.length, groups: cutGroups },
      seedTies, groupTies, lastSpotTie,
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
