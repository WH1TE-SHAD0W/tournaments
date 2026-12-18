/**
 * A blocked queue head is swapped for a ready match (RUL-013 AC1, AC2).
 *
 * What "busy" means here. A player is busy while a match with them is in play (`QueueTable.inPlay`, on
 * any table). `dealTableQueues` is wider: it treats everything on a table (in play, called and
 * scheduled) as occupying its players for that match's own queue window. Those windows are the slots of
 * `queueSlots` and are judged by `checkQueueChange`; here only a match in play blocks a head outright.
 * A called match stays in its queue. Besides that, two heads that start now cannot share a player: the
 * head of a called match wins (`QueuedMatch.called`), otherwise the lower `tableId`; the other counts as
 * blocked (`cause: 'head_clash'`). Players are identified by `playerKeys`.
 *
 * A swap clears `called` on both matches it moves: a call belongs to a table, so a moved match must not
 * keep a call for another table. The server withdraws the call in the same transaction (`swapBlockedQueueHeads`,
 * TAB-003 AC3); this function only reports the new state.
 *
 * Only the head of a table that can start now is judged: in service, no match in play, non-empty queue.
 * A table that is out of service, empty or has a match in play is skipped (its head starts later).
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
      /** The match that keeps the player busy: the one in play, or the other head that wins the player. */
      readonly busyMatchId: string;
      readonly cause: 'in_play' | 'head_clash';
    }
  | { readonly tableId: string; readonly status: 'skipped'; readonly reason: 'out_of_service' | 'empty_queue' | 'table_in_play' };

/** Options of `swapBlockedHeads`. */
export interface SwapBlockedHeadsOptions {
  /**
   * The group-per-table rule (RUL-013 item 4, RUL-012 item 1): for each group, the tables it is played
   * on (one, or two once shared, RUL-012 item 6). When given, a ready match is looked for first in the
   * blocked table's own queue (the earliest position wins); a swap with another table's queue is made
   * only when both matches are playoff matches (an empty `groupId`) or matches of groups played on both
   * of those tables. Absent: the earlier rule, any other table's queue.
   */
  readonly groupTables?: ReadonlyMap<string, readonly string[]>;
}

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
 * - A candidate is a match in the queue of another table that is in service (an out-of-service table
 *   gets no new matches, TAB-001 AC3) whose two players are free: not in play and not held by a ready
 *   head (AC1). The head of another table that can start now is never taken (that would block that
 *   table's ready head), so a match swapped into a head earlier is not taken either.
 * - The candidate that moves the plan least wins: the earliest slot start (the smallest displacement of
 *   the swap), then `tableId`, then queue position.
 * - A candidate is allowed only if `checkQueueChange` accepts the swap; the claim on players held by
 *   ready heads keeps two heads from sharing a player, so a swap never creates a new double-booking. If every ready match would, the queue is reported blocked.
 * - `keep` lists matches an admin has just placed: they are never taken as the ready match, and a
 *   blocked head in `keep` is reported blocked and left where it is, so a swap cannot undo that change.
 * - Greedy by `tableId`: a later table can be reported blocked because an earlier one took the only
 *   candidate. Exact matching is not attempted; with a few tables per event it is not worth the weight.
 */
export function swapBlockedHeads(
  queues: readonly QueueTable[],
  durationMinutes: number = DEFAULT_MATCH_MINUTES,
  keep: ReadonlySet<string> = new Set(),
  options: SwapBlockedHeadsOptions = {},
): SwapBlockedHeadsResult {
  const groupTables = options.groupTables;
  // RUL-013 item 4: may `x` and `y` trade places between tables `a` and `b`? Both playoff matches, or
  // both matches of groups played on both tables; never one of each.
  const onBoth = (m: QueuedMatch, a: string, b: string) => {
    const on = groupTables?.get(m.groupId) ?? [];
    return on.includes(a) && on.includes(b);
  };
  const mayCross = (x: QueuedMatch, y: QueuedMatch, a: string, b: string) =>
    (!x.groupId && !y.groupId) || (Boolean(x.groupId) && Boolean(y.groupId) && onBoth(x, a, b) && onBoth(y, a, b));
  const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  let current: readonly QueueTable[] = [...queues].sort((a, b) => byId(a.tableId, b.tableId));

  // Players in play, with the match that holds them. In-play matches never change here.
  const busy = new Map<string, string>();
  for (const t of current) {
    if (!t.inPlay) continue;
    for (const k of playerKeys(t.inPlay)) if (!busy.has(k)) busy.set(k, t.inPlay.matchId);
  }

  const startsNow = (t: QueueTable) => !t.outOfService && !t.inPlay && t.queue.length > 0;
  const headTables = current.filter(startsNow);

  // Who holds each player among the heads that stay ready or are swapped in, and why a head is blocked.
  const claimed = new Map<string, string>();
  const blocked = new Map<string, { playerKey: string; busyMatchId: string; cause: 'in_play' | 'head_clash' }>();
  const inPlayBlock = (head: QueuedMatch) => {
    const k = playerKeys(head).find((x) => busy.has(x));
    return k === undefined ? null : { playerKey: k, busyMatchId: busy.get(k) as string, cause: 'in_play' as const };
  };
  for (const t of headTables) {
    const b = inPlayBlock(t.queue[0]);
    if (b) blocked.set(t.tableId, b);
  }
  // Called heads claim their players first, then the others, each in table id order.
  for (const wantCalled of [true, false]) {
    for (const t of headTables) {
      const head = t.queue[0];
      if (blocked.has(t.tableId) || Boolean(head.called) !== wantCalled) continue;
      const k = playerKeys(head).find((x) => claimed.has(x));
      if (k !== undefined) {
        blocked.set(t.tableId, { playerKey: k, busyMatchId: claimed.get(k) as string, cause: 'head_clash' });
      } else {
        for (const x of playerKeys(head)) claimed.set(x, head.matchId);
      }
    }
  }

  const outcomes: TableHeadOutcome[] = [];
  for (const table of current.map((t) => t.tableId)) {
    const t = current.find((x) => x.tableId === table) as QueueTable;
    if (t.outOfService) { outcomes.push({ tableId: table, status: 'skipped', reason: 'out_of_service' }); continue; }
    if (t.inPlay) { outcomes.push({ tableId: table, status: 'skipped', reason: 'table_in_play' }); continue; }
    if (t.queue.length === 0) { outcomes.push({ tableId: table, status: 'skipped', reason: 'empty_queue' }); continue; }

    const head = t.queue[0];
    const why = blocked.get(table);
    if (!why) { outcomes.push({ tableId: table, status: 'ready' }); continue; }

    const heads = new Set(current.filter(startsNow).map((x) => x.queue[0].matchId));
    // A source of ready matches is a queue of another table that is in service (TAB-001 AC3: an
    // out-of-service table gets no new matches), not a head that starts now, with both players free.
    const free = (x: QueuedMatch) => playerKeys(x).every((k) => !busy.has(k) && !claimed.has(k));
    const others = queueSlots(current, durationMinutes)
      .map((s) => ({ s, owner: current.find((x) => x.tableId === s.tableId) as QueueTable }))
      .filter(({ s, owner }) => owner.tableId !== table && !owner.outOfService && owner.queue.includes(s.match) && !heads.has(s.match.matchId) && !keep.has(s.match.matchId) && free(s.match))
      .filter(({ s, owner }) => !groupTables || mayCross(head, s.match, table, owner.tableId))
      .map(({ s, owner }) => ({ match: s.match, tableId: owner.tableId, start: s.start, index: owner.queue.indexOf(s.match) }))
      .sort((a, b) => a.start - b.start || byId(a.tableId, b.tableId) || a.index - b.index);
    // RUL-013 item 4: with the group-per-table rule the table's own queue comes first, earliest position.
    const own = groupTables
      ? t.queue
          .slice(1)
          .map((match, i) => ({ match, tableId: table, start: 0, index: i + 1 }))
          .filter(({ match }) => !keep.has(match.matchId) && free(match))
      : [];
    const candidates = [...own, ...others];

    let done = false;
    for (const c of keep.has(head.matchId) ? [] : candidates) {
      const change = { kind: 'swap', matchId: head.matchId, otherMatchId: c.match.matchId } as const;
      const applied = applyQueueChange(current, change);
      if (!applied.ok || !checkQueueChange(current, change, durationMinutes).ok) continue;
      current = applied.queues.map((t) => ({ ...t, queue: t.queue.map((x) => (x.matchId === head.matchId || x.matchId === c.match.matchId ? { ...x, called: false } : x)) }));
      for (const x of playerKeys(c.match)) claimed.set(x, c.match.matchId);
      outcomes.push({ tableId: table, status: 'swapped', blockedMatchId: head.matchId, readyMatchId: c.match.matchId, fromTableId: c.tableId });
      done = true;
      break;
    }
    if (!done) outcomes.push({ tableId: table, status: 'blocked', matchId: head.matchId, ...why });
  }
  return { queues: current, tables: outcomes };
}
