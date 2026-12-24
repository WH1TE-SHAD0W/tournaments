import type { Bracket, BracketMatch, MatchCount, SlotSource } from '@tournaments/rules';
import type { BracketPreviewView, LastSpotDecider, PlayerRef, QualifiersView } from './playoffs-api';
import type { LayoutMatch } from '../dashboard/playoffs/bracket-layout';
import type { NamedPlayer } from '@/lib/player-name';

/**
 * Pure helpers of the admin bracket preview (BRK-002 item 2, BRK-003 item 1, BRK-004 items 1 and 3). They only read the
 * server's answers; every rule (who qualifies, the seeds, the brackets, the counts) is decided by the server and
 * `packages/rules`.
 */

const collator = new Intl.Collator('sk');

/**
 * BRK-003 item 1: the tie for the last spot is open while the qualifiers wait on it and no decider has taken the spot.
 * The owner's decision of 2026-12-18: while it is open the admin sees the flashing notice.
 */
export function lastSpotTieOpen(view: QualifiersView): boolean {
  return view.status === 'ties_to_settle' && view.lastSpotTie !== null && view.lastSpotTie.decider?.status !== 'settled';
}

/**
 * RUL-010 item 1, as the server accepts it (`chooseTieDecider`): the criterion left every player of the tie level, no
 * other tie is held back, and no decider is waiting for its matches.
 */
export function canChooseDecider(view: QualifiersView): boolean {
  const tie = view.lastSpotTie;
  if (!lastSpotTieOpen(view) || !tie) return false;
  const stillTied = tie.criterion?.status === 'still_tied' ? tie.criterion.stillTied : null;
  if (!stillTied || stillTied.players.length !== tie.players.length) return false;
  if (view.groupTies.length > 0) return false;
  return tie.decider === null || tie.decider.status === 'still_tied';
}

/** A tie the admin has to decide, as the notice and the resolution show it. `groupId` is null for the last spot between groups. */
export interface OpenTie {
  key: string;
  groupId: string | null;
  groupName: string | null;
  players: PlayerRef[];
  spots: number | null;
  decider: LastSpotDecider | null;
  /** The server accepts a decider now. */
  choosable: boolean;
}

/**
 * BRK-003 item 1, RUL-010 item 5: every tie the admin decides. The ties inside groups come first, by group name; the tie
 * for the last spot between groups depends on them.
 */
export function openTies(view: QualifiersView): OpenTie[] {
  if (view.status !== 'ties_to_settle') return [];
  const inGroups = view.groupTies
    .filter((g) => g.heldBack)
    .map((g): OpenTie => ({
      key: g.groupId, groupId: g.groupId, groupName: g.groupName, players: g.players, spots: g.spots, decider: g.decider,
      choosable: g.decider === null || g.decider.status === 'still_tied',
    }))
    .sort((a, b) => collator.compare(a.groupName ?? '', b.groupName ?? ''));
  const last = view.lastSpotTie;
  if (!last || !lastSpotTieOpen(view)) return inGroups;
  return [...inGroups, { key: 'last-spot', groupId: null, groupName: null, players: last.players, spots: last.spots, decider: last.decider, choosable: canChooseDecider(view) }];
}

/** RUL-010 items 4 and 5: level players wait for the recorded draw. */
export function drawPending(view: QualifiersView): boolean {
  return view.drawPending ?? view.status === 'seed_draw_pending';
}

/** Why Confirm is off (BRK-003 item 2, BRK-004 item 3): one reason, the first that applies, or null when it may be confirmed. */
export type ConfirmBlock =
  | 'provisional'
  | 'noGroups'
  | 'tie'
  | 'deciderWaiting'
  | 'groupDeciderWaiting'
  | 'groupTie'
  | 'seedDraw'
  | 'confirmed'
  | 'tooFew'
  | 'invalid'
  | 'loading';

export function confirmBlock(view: QualifiersView | undefined, preview: BracketPreviewView | undefined): ConfirmBlock | null {
  if (!view || !preview) return 'loading';
  switch (view.status) {
    case 'confirmed':
      return 'confirmed';
    case 'no_groups':
      return 'noGroups';
    case 'provisional':
      return 'provisional';
    case 'seed_draw_pending':
      return 'seedDraw';
    case 'ties_to_settle': {
      // What the admin can do now comes first; waiting for matches is said only when nothing else is left to do.
      const ties = openTies(view);
      const next = ties.find((tie) => tie.choosable);
      if (next) return next.groupId === null ? 'tie' : 'groupTie';
      if (drawPending(view)) return 'seedDraw';
      const waiting = ties.find((tie) => tie.decider?.status === 'waiting');
      if (waiting) return waiting.groupId === null ? 'deciderWaiting' : 'groupDeciderWaiting';
      return view.groupTies.length > 0 ? 'groupTie' : 'tie';
    }
    case 'settled':
      break;
  }
  // BRK-001 item 1: the server keeps the preview closed while a group match is unfinished.
  if (preview.blocker === 'group_stage_incomplete') return 'provisional';
  if (preview.blocker === 'too_few_qualifiers') return 'tooFew';
  if (preview.blocker === 'invalid_qualifiers') return 'invalid';
  if (preview.blocker === 'confirmed') return 'confirmed';
  if (!preview.canConfirm || !preview.version || !preview.brackets) return 'loading';
  return null;
}

/** The round names of the prototype (FINÁLE, SEMIFINÁLE, ŠTVRŤFINÁLE, OSEMFINÁLE), then a numbered round. */
export type RoundName =
  | { key: 'playIn' }
  | { key: 'final' }
  | { key: 'thirdPlace' }
  | { key: 'semi' }
  | { key: 'quarter' }
  | { key: 'roundOf16' }
  | { key: 'round'; round: number };

export function roundName(bracket: Bracket, match: BracketMatch): RoundName {
  if (match.stage === 'play_in') return { key: 'playIn' };
  if (match.stage === 'third_place') return { key: 'thirdPlace' };
  const fromEnd = bracket.rounds - match.round;
  if (fromEnd === 0) return { key: 'final' };
  if (fromEnd === 1) return { key: 'semi' };
  if (fromEnd === 2) return { key: 'quarter' };
  if (fromEnd === 3) return { key: 'roundOf16' };
  return { key: 'round', round: match.round };
}

export interface BracketColumn {
  /** Stable id of the column: `P` for the play-in, `R<n>` for a main round, `T` for the third-place match. */
  id: string;
  name: RoundName;
  matches: Array<{ match: BracketMatch; number: number }>;
}

/**
 * The bracket as columns, left to right: the play-in, the main rounds, the final, and the third-place match last. Every
 * match gets a number in the bracket's own order, so a slot can say "winner of match 3".
 */
export function bracketColumns(bracket: Bracket): { columns: BracketColumn[]; numberOf: Map<string, number> } {
  const numberOf = new Map(bracket.matches.map((m, i) => [m.key, i + 1]));
  const columns: BracketColumn[] = [];
  const byId = new Map<string, BracketColumn>();
  for (const match of bracket.matches) {
    const id = match.stage === 'play_in' ? 'P' : match.stage === 'third_place' ? 'T' : `R${match.round}`;
    let column = byId.get(id);
    if (!column) {
      column = { id, name: roundName(bracket, match), matches: [] };
      byId.set(id, column);
      columns.push(column);
    }
    column.matches.push({ match, number: numberOf.get(match.key) ?? 0 });
  }
  // The third-place match is listed before the final in the bracket; on screen it comes after it.
  const third = columns.findIndex((c) => c.id === 'T');
  if (third >= 0) columns.push(...columns.splice(third, 1));
  return { columns, numberOf };
}

/** What a slot shows: a seeded player, or the winner or loser of an earlier match. */
export type SlotView =
  | { kind: 'seed'; seed: number; playerId: string }
  | { kind: 'winner'; number: number }
  | { kind: 'loser'; number: number };

export function slotView(slot: SlotSource, numberOf: Map<string, number>): SlotView {
  if (slot.kind === 'seed') return { kind: 'seed', seed: slot.seed, playerId: slot.playerId };
  return { kind: slot.kind, number: numberOf.get(slot.matchKey) ?? 0 };
}

/** A match count as text: one number when the fewest and the most are equal, else a range ("2–4"). */
export function countText(count: MatchCount): string {
  return count.fewest === count.most ? String(count.fewest) : `${count.fewest}–${count.most}`;
}

/** The seed as the prototype shows it: two digits ("01"). */
export const seedLabel = (seed: number) => String(seed).padStart(2, '0');

/**
 * BRK-002 item 1: the client-side limit of the qualifier rule, mirroring the server's (`setQualifiersRule`): per group no
 * more than the largest group, a total no more than the players. The qualifiers view carries the group sizes, which still
 * count a withdrawn player (BRK-002 Default), so this limit can be looser than the server's active-player count; the
 * server's 400 on `count` stays the check.
 */
export function ruleLimit(view: QualifiersView, mode: QualifiersView['rule']['mode']): number {
  const sizes = view.cutLine.groups.map((g) => g.size);
  return mode === 'per_group' ? Math.max(0, ...sizes) : sizes.reduce((sum, n) => sum + n, 0);
}

/**
 * The rule cannot change once the playoff has begun (`setQualifiersRule` answers 409 `stage`): the bracket is confirmed,
 * or a decider for the last spot has created its matches.
 */
export function ruleReadOnly(view: QualifiersView): boolean {
  const deciders = [view.lastSpotTie, ...view.groupTies, ...(view.settledGroupTies ?? [])].map((tie) => tie?.decider);
  return view.status === 'confirmed' || deciders.some((d) => (d?.matchIds.length ?? 0) > 0);
}

/**
 * BRK-002 item 1 Default (#899): the total suggested for a division, the largest power of two (2, 4, 8, 16, …) no bigger
 * than `players`, so the bracket needs no byes or play-in. A suggestion, not a rule: any other total may be saved and the
 * bracket modes (BRK-004, RUL-011) handle it. Fewer than 2 players have no suggestion (`null`): a bracket needs two.
 */
export function suggestedTotal(players: number): number | null {
  if (!Number.isFinite(players) || players < 2) return null;
  let total = 2;
  while (total * 2 <= players) total *= 2;
  return total;
}

/** BRK-006 item 1: the text that says why the placings are not fixed yet, keyed by the server's reason. */
export type WaitingKey =
  | 'placings.waiting.final_not_decided'
  | 'placings.waiting.third_place_not_decided'
  | 'placings.waiting.no_final'
  | 'placings.waiting.winner_not_in_match'
  | 'placings.waiting.group_stage_incomplete'
  | 'placings.waiting.other';

export function waitingKey(reason: string | null): WaitingKey {
  switch (reason) {
    case 'final_not_decided':
    case 'third_place_not_decided':
    case 'no_final':
    case 'winner_not_in_match':
    case 'group_stage_incomplete': // BRK-006 item 4 (#1321): a division without a bracket waits for its last group match
      return `placings.waiting.${reason}`;
    default:
      return 'placings.waiting.other';
  }
}

export type CompleteFailureKey = WaitingKey | 'placings.complete.stale' | 'placings.complete.stage' | 'placings.complete.notFound';

/**
 * BRK-006 item 1: what a refused completion says, by the server's code and field (`completeDivision`, service.ts):
 * `STALE_VERSION` (a result changed since the admin looked), `INVALID_STATE` with `stage` (not in its playoffs or
 * already complete) or with the reason the placings are not fixed, and `NOT_FOUND`. Any other code keeps the shared
 * error text (`key` null).
 */
export function completeFailure(code: string, field: string | undefined): { key: CompleteFailureKey | null; code: string } {
  if (code === 'STALE_VERSION') return { key: 'placings.complete.stale', code };
  if (code === 'NOT_FOUND') return { key: 'placings.complete.notFound', code };
  if (code === 'INVALID_STATE') return { key: field === 'stage' ? 'placings.complete.stage' : waitingKey(field ?? null), code };
  return { key: null, code };
}

/** A match of the rules package's bracket as the sheet layout reads it (#1054). */
export interface SheetMatch extends LayoutMatch {
  source: BracketMatch;
  number: number;
}

/** The bracket's matches as the sheet's rounds: play-in round 0 first, the final last; the third-place match apart. */
export function sheetRounds(bracket: Bracket, numberOf: Map<string, number>): Array<{ round: number; matches: SheetMatch[] }> {
  const rounds = new Map<number, SheetMatch[]>();
  for (const match of bracket.matches) {
    if (match.stage === 'third_place') continue;
    const round = match.stage === 'play_in' ? 0 : match.round;
    const list = rounds.get(round) ?? [];
    list.push({ id: match.key, round, nextMatchId: match.nextMatchKey, nextSlot: match.nextSlot, source: match, number: numberOf.get(match.key) ?? 0 });
    rounds.set(round, list);
  }
  return [...rounds.entries()].sort(([a], [b]) => a - b).map(([round, matches]) => ({ round, matches }));
}

/** A division card's play-off state in the bracket section (#1118, ported from the AI Studio `BracketView`). */
export type OverviewState = 'generated' | 'ready' | 'blocked' | 'waiting';

/** One pairing of the bracket's first round as a division card shows it (BRK-004: seeds from the group results). */
export interface OverviewPair {
  id: string;
  number: number;
  playerA: NamedPlayer | null;
  playerB: NamedPlayer | null;
}

/**
 * The state a division card shows (#1118; BRK-001, BRK-004 read only). `generated`: the bracket is confirmed (its
 * matches exist, or the division has moved on to the play-offs or completed). `ready`: the group stage is complete and
 * the qualifiers are known, so the preview can draw the bracket (a tie or a seed draw may still be open there).
 * `blocked`: the group stage is complete but the qualifiers cannot make a bracket (too few or not valid).
 * `waiting`: anything earlier, the groups are still playing or not locked.
 */
export function overviewState(
  stage: string,
  preview: Pick<BracketPreviewView, 'status' | 'blocker'> | null | undefined,
  pairCount: number,
): OverviewState {
  if (pairCount > 0 || stage === 'playoffs' || stage === 'completed' || preview?.status === 'confirmed') return 'generated';
  if (stage !== 'group_stage' || !preview) return 'waiting';
  if (preview.blocker === 'group_stage_incomplete') return 'waiting';
  // The groups are done but the qualifiers cannot make a bracket (too few, or not valid): the preview says why.
  if (preview.blocker === 'too_few_qualifiers' || preview.blocker === 'invalid_qualifiers') return 'blocked';
  return preview.status === 'settled' || preview.status === 'ties_to_settle' || preview.status === 'seed_draw_pending' ? 'ready' : 'waiting';
}

/** The first-round pairings of a confirmed bracket, in drawing order (the console bracket's first round). */
export function overviewPairs(
  rounds: ReadonlyArray<{ round: number; matches: ReadonlyArray<{ id: string; playerA: NamedPlayer | null; playerB: NamedPlayer | null }> }>,
): OverviewPair[] {
  const first = [...rounds].sort((a, b) => a.round - b.round)[0];
  if (!first) return [];
  return first.matches.map((m, i) => ({ id: m.id, number: i + 1, playerA: m.playerA, playerB: m.playerB }));
}
