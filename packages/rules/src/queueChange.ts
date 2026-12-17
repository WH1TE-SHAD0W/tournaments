/**
 * Checks a manual queue change for double-booking (TAB-004 AC2).
 *
 * Slot model is the one dealing uses (`refillTableQueues` in the server tables service, and
 * tableAllocation.ts): minutes count from "now", a match in play on a table occupies [0, d), and the
 * queued matches follow back to back, each `d` (15) minutes long. So the first queued match starts at
 * `queueStartMinute` = d when a match is in play on the table, otherwise 0. Matches already called stay
 * in `queue` (they are still waiting). The start is derived from `inPlay` and never passed in, so it
 * cannot contradict it. Dealing's `freeAtMinute` (the end of everything on the table) is a different
 * quantity and must not be used here. Players are identified by `playerKeys`.
 *
 * Not checked here: a table that is out of service and the queue depth. The caller (#302) must refuse
 * a change onto an out-of-service table (TAB-001 AC3); depth is not limited for manual changes
 * (TAB-004 AC1: any table, at any time).
 */

import { DEFAULT_MATCH_MINUTES, KeyedMatch, playerKeys, slotsOverlap } from './tableAllocation.js';

export type QueuedMatch = KeyedMatch & {
  readonly matchId: string;
  /** The match has already been called to its table (used by `swapBlockedHeads`; ignored here). */
  readonly called?: boolean;
};

export interface QueueTable {
  readonly tableId: string;
  /** The table is out of service (TAB-001). Informational: `checkQueueChange` does not look at it; see the header. */
  readonly outOfService?: boolean;
  /** The match being played now, if any; it cannot be changed. */
  readonly inPlay?: QueuedMatch;
  /** Waiting matches in order (including called ones). */
  readonly queue: readonly QueuedMatch[];
}

export type QueueChange =
  /** Put a match at `toIndex` (0-based, in the target queue without the match) of any table's queue. */
  | { readonly kind: 'move'; readonly matchId: string; readonly toTableId: string; readonly toIndex: number }
  /** Reorder within the match's own table. */
  | { readonly kind: 'reorder'; readonly matchId: string; readonly toIndex: number }
  | { readonly kind: 'swap'; readonly matchId: string; readonly otherMatchId: string };

export type QueueChangeRefusal =
  | { readonly code: 'unknown_match'; readonly matchId: string }
  | { readonly code: 'unknown_table'; readonly tableId: string }
  | { readonly code: 'position_out_of_range'; readonly toIndex: number }
  | { readonly code: 'match_in_play'; readonly matchId: string }
  | { readonly code: 'same_match'; readonly matchId: string }
  | {
      readonly code: 'player_clash';
      /** The player key (see `playerKeys`) who would be in two matches at once. */
      readonly playerKey: string;
      /** The match of the new overlapping pair that the change moved (or one of them if both moved). */
      readonly matchId: string;
      /** The other match it overlaps. */
      readonly clashingMatchId: string;
    };

export type QueueChangeResult =
  | { readonly ok: true; readonly queues: readonly QueueTable[] }
  | { readonly ok: false; readonly reason: QueueChangeRefusal };

export interface QueueSlot {
  readonly match: QueuedMatch;
  readonly tableId: string;
  readonly start: number;
  readonly end: number;
}

/** The slot of every match on every table (in-play first, then the queue), per the model above. */
export function queueSlots(queues: readonly QueueTable[], duration: number = DEFAULT_MATCH_MINUTES): QueueSlot[] {
  const out: QueueSlot[] = [];
  for (const t of queues) {
    const queueStart = t.inPlay ? duration : 0;
    if (t.inPlay) out.push({ match: t.inPlay, tableId: t.tableId, start: 0, end: duration });
    t.queue.forEach((match, i) => {
      const start = queueStart + i * duration;
      out.push({ match, tableId: t.tableId, start, end: start + duration });
    });
  }
  return out;
}

/** Applies a change to a copy of the queues; refuses only invalid changes (no clash check). */
export function applyQueueChange(queues: readonly QueueTable[], change: QueueChange): QueueChangeResult {
  const refuse = (reason: QueueChangeRefusal): QueueChangeResult => ({ ok: false, reason });
  const find = (matchId: string) => {
    for (const t of queues) {
      if (t.inPlay?.matchId === matchId) return { table: t, index: -1, inPlay: true };
      const index = t.queue.findIndex((m) => m.matchId === matchId);
      if (index >= 0) return { table: t, index, inPlay: false };
    }
    return null;
  };

  const src = find(change.matchId);
  if (!src) return refuse({ code: 'unknown_match', matchId: change.matchId });
  if (src.inPlay) return refuse({ code: 'match_in_play', matchId: change.matchId });
  const match = src.table.queue[src.index];

  if (change.kind === 'swap') {
    if (change.otherMatchId === change.matchId) return refuse({ code: 'same_match', matchId: change.matchId });
    const dst = find(change.otherMatchId);
    if (!dst) return refuse({ code: 'unknown_match', matchId: change.otherMatchId });
    if (dst.inPlay) return refuse({ code: 'match_in_play', matchId: change.otherMatchId });
    const other = dst.table.queue[dst.index];
    return {
      ok: true,
      queues: queues.map((t) => ({
        ...t,
        queue: t.queue.map((m) => (m.matchId === match.matchId ? other : m.matchId === other.matchId ? match : m)),
      })),
    };
  }

  const targetId = change.kind === 'move' ? change.toTableId : src.table.tableId;
  const target = queues.find((t) => t.tableId === targetId);
  if (!target) return refuse({ code: 'unknown_table', tableId: targetId });
  const base = target.queue.filter((m) => m.matchId !== match.matchId);
  if (!Number.isInteger(change.toIndex) || change.toIndex < 0 || change.toIndex > base.length) {
    return refuse({ code: 'position_out_of_range', toIndex: change.toIndex });
  }
  const placed = [...base.slice(0, change.toIndex), match, ...base.slice(change.toIndex)];
  return {
    ok: true,
    queues: queues.map((t) => {
      if (t.tableId === targetId) return { ...t, queue: placed };
      if (t.tableId === src.table.tableId) return { ...t, queue: t.queue.filter((m) => m.matchId !== match.matchId) };
      return t;
    }),
  };
}

/** Pairs of matches that share a player and overlap in time, keyed `idA|idB` (ids sorted), with the player. */
function overlapPairs(slots: readonly QueueSlot[]): Map<string, { playerKey: string; a: string; b: string }> {
  const out = new Map<string, { playerKey: string; a: string; b: string }>();
  for (let i = 0; i < slots.length; i++) {
    for (let j = i + 1; j < slots.length; j++) {
      const x = slots[i];
      const y = slots[j];
      if (!slotsOverlap(x.start, x.end, y.start, y.end)) continue;
      const theirs = playerKeys(y.match);
      const shared = playerKeys(x.match).find((k) => theirs.includes(k));
      if (shared === undefined) continue;
      const [lo, hi] = x.match.matchId < y.match.matchId ? [x, y] : [y, x];
      out.set(`${lo.match.matchId}|${hi.match.matchId}`, { playerKey: shared, a: x.match.matchId, b: y.match.matchId });
    }
  }
  return out;
}

/**
 * Applies `change` to a copy of `queues` and refuses it if it creates a double-booking.
 *
 * The rule: refuse only a player overlap that exists after the change and did not exist before it (the
 * same pair of matches). An overlap that already existed (for example because a table finished early
 * and shifted its queue) never blocks a change, whether the change leaves it, moves it or reduces it.
 * The refusal names the match of the new pair whose slot the change moved (`matchId`; when both moved, the one the admin moved) and the other match.
 * The input is not mutated.
 */
export function checkQueueChange(
  queues: readonly QueueTable[],
  change: QueueChange,
  durationMinutes: number = DEFAULT_MATCH_MINUTES,
): QueueChangeResult {
  const applied = applyQueueChange(queues, change);
  if (!applied.ok) return applied;
  const before = overlapPairs(queueSlots(queues, durationMinutes));
  // The matches whose slot (table or start) the change moved, including those that shift in a queue.
  const slotBefore = new Map(queueSlots(queues, durationMinutes).map((x) => [x.match.matchId, `${x.tableId}@${x.start}`]));
  const afterSlots = queueSlots(applied.queues, durationMinutes);
  const moved = new Set(afterSlots.filter((x) => slotBefore.get(x.match.matchId) !== `${x.tableId}@${x.start}`).map((x) => x.match.matchId));
  for (const [key, pair] of overlapPairs(afterSlots)) {
    if (before.has(key)) continue;
    // Name the match whose slot changed; when both changed, the one the admin moved.
    const asked = [change.matchId, ...(change.kind === 'swap' ? [change.otherMatchId] : [])];
    const first = moved.has(pair.a) && moved.has(pair.b) ? asked.find((id) => id === pair.a || id === pair.b) ?? pair.a : moved.has(pair.b) && !moved.has(pair.a) ? pair.b : pair.a;
    const [matchId, clashingMatchId] = first === pair.a ? [pair.a, pair.b] : [pair.b, pair.a];
    return { ok: false, reason: { code: 'player_clash', playerKey: pair.playerKey, matchId, clashingMatchId } };
  }
  return { ok: true, queues: applied.queues };
}
