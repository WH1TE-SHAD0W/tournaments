/**
 * Checks a manual queue change for double-booking (TAB-004 AC2).
 *
 * Slot model is the one used for dealing (tableAllocation.ts): a table is free at `freeAtMinute`,
 * its queued matches follow back to back, each `durationMinutes` long. A match in play on a table
 * occupies the slot that ends at `freeAtMinute`. Players are identified by `playerKeys`.
 */

import { DEFAULT_MATCH_MINUTES, KeyedMatch, playerKeys, slotsOverlap } from './tableAllocation.js';

export type QueuedMatch = KeyedMatch & { readonly matchId: string };

export interface QueueTable {
  readonly tableId: string;
  /** When the table is next free, i.e. the start of its first queued match. */
  readonly freeAtMinute: number;
  /** The match being played now, if any; it cannot be changed. */
  readonly inPlay?: QueuedMatch;
  /** Upcoming matches in order. */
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
      /** The match the change moved to a clashing slot. */
      readonly matchId: string;
      /** The other match it overlaps. */
      readonly clashingMatchId: string;
    };

export type QueueChangeResult =
  | { readonly ok: true; readonly queues: readonly QueueTable[] }
  | { readonly ok: false; readonly reason: QueueChangeRefusal };

interface Slot {
  readonly match: QueuedMatch;
  readonly tableId: string;
  readonly start: number;
  readonly end: number;
}

function slotsOf(queues: readonly QueueTable[], duration: number): Slot[] {
  const out: Slot[] = [];
  for (const t of queues) {
    if (t.inPlay) {
      out.push({ match: t.inPlay, tableId: t.tableId, start: t.freeAtMinute - duration, end: t.freeAtMinute });
    }
    t.queue.forEach((match, i) => {
      const start = t.freeAtMinute + i * duration;
      out.push({ match, tableId: t.tableId, start, end: start + duration });
    });
  }
  return out;
}

function withQueue(queues: readonly QueueTable[], tableId: string, queue: readonly QueuedMatch[]): QueueTable[] {
  return queues.map((t) => (t.tableId === tableId ? { ...t, queue } : t));
}

/**
 * Applies `change` to a copy of `queues` and refuses it if it would put a player in two matches at once.
 *
 * Only matches whose slot (table or start) the change moves are judged, each against every other match
 * in the queues after the change. An overlap between two matches the change leaves where they were is
 * not the change's doing and does not block it. A moved match that still clashes after the move is
 * refused, even if it clashed before. The input is not mutated.
 */
export function checkQueueChange(
  queues: readonly QueueTable[],
  change: QueueChange,
  durationMinutes: number = DEFAULT_MATCH_MINUTES,
): QueueChangeResult {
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

  let next: QueueTable[];
  if (change.kind === 'swap') {
    if (change.otherMatchId === change.matchId) return refuse({ code: 'same_match', matchId: change.matchId });
    const dst = find(change.otherMatchId);
    if (!dst) return refuse({ code: 'unknown_match', matchId: change.otherMatchId });
    if (dst.inPlay) return refuse({ code: 'match_in_play', matchId: change.otherMatchId });
    const other = dst.table.queue[dst.index];
    next = queues.map((t) => {
      const q = t.queue.map((m) => (m.matchId === match.matchId ? other : m.matchId === other.matchId ? match : m));
      return { ...t, queue: q };
    });
  } else {
    const targetId = change.kind === 'move' ? change.toTableId : src.table.tableId;
    const target = queues.find((t) => t.tableId === targetId);
    if (!target) return refuse({ code: 'unknown_table', tableId: targetId });
    const base = target.queue.filter((m) => m.matchId !== match.matchId);
    if (!Number.isInteger(change.toIndex) || change.toIndex < 0 || change.toIndex > base.length) {
      return refuse({ code: 'position_out_of_range', toIndex: change.toIndex });
    }
    const placed = [...base.slice(0, change.toIndex), match, ...base.slice(change.toIndex)];
    next = withQueue(
      src.table.tableId === targetId ? queues : withQueue(queues, src.table.tableId, src.table.queue.filter((m) => m.matchId !== match.matchId)),
      targetId,
      placed,
    );
  }

  const before = new Map(slotsOf(queues, durationMinutes).map((s) => [s.match.matchId, s]));
  const after = slotsOf(next, durationMinutes);
  const moved = after.filter((s) => {
    const b = before.get(s.match.matchId);
    return !b || b.tableId !== s.tableId || b.start !== s.start;
  });
  for (const m of moved) {
    const mine = playerKeys(m.match);
    for (const o of after) {
      if (o.match.matchId === m.match.matchId || !slotsOverlap(m.start, m.end, o.start, o.end)) continue;
      const theirs = playerKeys(o.match);
      const shared = mine.find((k) => theirs.includes(k));
      if (shared !== undefined) {
        return refuse({ code: 'player_clash', playerKey: shared, matchId: m.match.matchId, clashingMatchId: o.match.matchId });
      }
    }
  }
  return { ok: true, queues: next };
}
