/**
 * A blocked queue head is swapped for a ready match (RUL-013 AC1, AC2).
 *
 * Meanings, the same as dealing (`dealTableQueues`): a player is busy only while a match with them is
 * in play (`QueueTable.inPlay`, on any table). A called match is still in its queue and does not make
 * its players busy. Players are identified by `playerKeys`. Only the head of a table that can start
 * now is judged: in service, no match in play, non-empty queue. A table that is out of service, empty
 * or has a match in play is skipped (its head starts later, after the match in play).
 */

import { applyQueueChange, checkQueueChange, queueSlots, QueueTable, QueuedMatch } from './queueChange.js';
import { DEFAULT_MATCH_MINUTES, playerKeys } from './tableAllocation.js';

export type TableHeadOutcome =
  /** The head is ready; nothing changes. */
  | { readonly tableId: string; readonly status: 'ready' }
  /** The head was blocked; `readyMatchId` (from `fromTableId`) took its place and `blockedMatchId` took its position. */
  | {
      readonly tableId: string;
      readonly status: 'swapped';
      readonly blockedMatchId: string;
      readonly readyMatchId: string;
      readonly fromTableId: string;
    }
  /** The head is blocked and no allowed ready match exists; the queue is left as it is (AC2). */
  | {
      readonly tableId: string;
      readonly status: 'blocked';
      readonly matchId: string;
      /** The player who is busy. */
      readonly playerKey: string;
      /** The match in play that keeps the player busy. */
      readonly busyMatchId: string;
    }
  | { readonly tableId: string; readonly status: 'skipped'; readonly reason: 'out_of_service' | 'empty_queue' | 'table_in_play' };

export interface SwapBlockedHeadsResult {
  /** The queues after the swaps (a new copy; the input is not changed). */
  readonly queues: readonly QueueTable[];
  /** One outcome per table, in `tableId` order. */
  readonly tables: readonly TableHeadOutcome[];
}

/**
 * Swaps every blocked head for a ready match from another queue (AC1) or reports it blocked (AC2).
 *
 * Rules, all fixed and independent of the order of `queues`:
 * - Blocked tables are handled in `tableId` order, one after the other on the queues as already changed,
 *   so no match is used twice.
 * - A candidate is a match in another table's queue whose two players are both free (AC1). The head of
 *   another table that can start now is never taken (that would block that table's ready head), so a
 *   match swapped into a head earlier is not taken either.
 * - The candidate that moves the plan least wins: the earliest slot start (the smallest displacement of
 *   the swap), then `tableId`, then queue position.
 * - A candidate is allowed only if `checkQueueChange` accepts the swap and the new head shares no player
 *   with another head that starts now, so a swap never creates a new double-booking. If every ready match would, the queue is reported blocked.
 * - Greedy by `tableId`: a later table can be reported blocked because an earlier one took the only
 *   candidate. Exact matching is not attempted; with a few tables per event it is not worth the weight.
 */
export function swapBlockedHeads(
  queues: readonly QueueTable[],
  durationMinutes: number = DEFAULT_MATCH_MINUTES,
): SwapBlockedHeadsResult {
  let current: readonly QueueTable[] = [...queues].sort((a, b) => (a.tableId < b.tableId ? -1 : a.tableId > b.tableId ? 1 : 0));

  // Who is in play, and in which match. In-play matches never change here.
  const busy = new Map<string, string>();
  for (const t of current) {
    if (!t.inPlay) continue;
    for (const k of playerKeys(t.inPlay)) if (!busy.has(k)) busy.set(k, t.inPlay.matchId);
  }
  const busyKey = (m: QueuedMatch) => playerKeys(m).find((k) => busy.has(k));

  const startsNow = (t: QueueTable) => !t.outOfService && !t.inPlay && t.queue.length > 0;
  const outcomes: TableHeadOutcome[] = [];

  for (const table of current.map((t) => t.tableId)) {
    const t = current.find((x) => x.tableId === table) as QueueTable;
    if (t.outOfService) { outcomes.push({ tableId: table, status: 'skipped', reason: 'out_of_service' }); continue; }
    if (t.inPlay) { outcomes.push({ tableId: table, status: 'skipped', reason: 'table_in_play' }); continue; }
    if (t.queue.length === 0) { outcomes.push({ tableId: table, status: 'skipped', reason: 'empty_queue' }); continue; }

    const head = t.queue[0];
    const key = busyKey(head);
    if (key === undefined) { outcomes.push({ tableId: table, status: 'ready' }); continue; }

    const heads = new Set(current.filter(startsNow).map((x) => x.queue[0].matchId));
    const candidates = queueSlots(current, durationMinutes)
      .map((s) => ({ s, t: current.find((x) => x.tableId === s.tableId) as QueueTable }))
      .filter(({ s, t: owner }) => owner.tableId !== table && owner.queue.includes(s.match) && !heads.has(s.match.matchId) && busyKey(s.match) === undefined)
      .map(({ s, t: owner }) => ({ match: s.match, tableId: owner.tableId, start: s.start, index: owner.queue.indexOf(s.match) }))
      .sort((a, b) => a.start - b.start || (a.tableId < b.tableId ? -1 : a.tableId > b.tableId ? 1 : 0) || a.index - b.index);

    let done = false;
    for (const c of candidates) {
      const change = { kind: 'swap', matchId: head.matchId, otherMatchId: c.match.matchId } as const;
      if (!checkQueueChange(current, change, durationMinutes).ok) continue;
      const applied = applyQueueChange(current, change);
      if (!applied.ok) continue;
      // The new head must not share a player with another head that starts now, even where an older
      // overlap (for example with a match of an out-of-service table) made `checkQueueChange` accept it.
      const others = applied.queues.filter((x) => x.tableId !== table && startsNow(x)).flatMap((x) => playerKeys(x.queue[0]));
      if (playerKeys(c.match).some((k) => others.includes(k))) continue;
      current = applied.queues;
      outcomes.push({ tableId: table, status: 'swapped', blockedMatchId: head.matchId, readyMatchId: c.match.matchId, fromTableId: c.tableId });
      done = true;
      break;
    }
    if (!done) {
      outcomes.push({ tableId: table, status: 'blocked', matchId: head.matchId, playerKey: key, busyMatchId: busy.get(key) as string });
    }
  }
  return { queues: current, tables: outcomes };
}
