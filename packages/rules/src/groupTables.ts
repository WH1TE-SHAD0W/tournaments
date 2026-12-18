/**
 * Group stage: a whole group plays all its matches on one table (RUL-012 items 1, 2, 5).
 * Pure functions: which table each group plays on, and the order of a table's matches.
 */

import { GroupFixtures, ScheduledMatch } from './masterOrder.js';

/** A group to place on a table (RUL-012 item 1). */
export interface GroupForTable {
  readonly groupId: string;
  /** Position of the group's division in the tournament's division order (ties between equal groups). */
  readonly divisionOrder: number;
  /** Position of the group inside its division, from 1 (ties between equal groups). */
  readonly groupNumber: number;
  /** Matches of the group still to play. */
  readonly matchCount: number;
  /** The table the group already plays on; such a group keeps it. Null or absent: not assigned yet. */
  readonly tableId?: string | null;
}

/** A table that groups can be placed on. */
export interface TableForGroups {
  readonly tableId: string;
  readonly outOfService?: boolean;
  /**
   * Matches still to play on this table that are not part of the groups passed in (for example playoff
   * matches in its queue or groups of another division that are not passed). Default 0.
   */
  readonly load?: number;
}

export interface GroupTableAssignment {
  readonly groupId: string;
  /** Null only when there is no table in service to place the group on. */
  readonly tableId: string | null;
}

/** Table ids compare as plain strings, as everywhere else in the rules (RUL-013 item 3). */
function byId(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Assigns every group without a table to an in-service table, balanced by match count (RUL-012 item 1).
 *
 * - A group that already has a table keeps it, and its matches count towards that table's load.
 * - The other groups are placed largest first (most matches; ties by division order, then group
 *   number), each on the in-service table with the lowest load (ties: the lower table id).
 * - A table's load is its `load` plus the matches of the groups on it.
 * - Tables out of service get no group. With no table in service, a group without a table stays
 *   without one.
 *
 * Returns the groups that already had a table first (in input order), then the newly placed groups in
 * the order they were placed; that order is the order in which a table plays its groups (item 2).
 */
export function assignGroupsToTables(
  groups: readonly GroupForTable[],
  tables: readonly TableForGroups[],
): readonly GroupTableAssignment[] {
  const load = new Map<string, number>();
  for (const t of tables) load.set(t.tableId, Math.max(0, t.load ?? 0));
  const inService = tables.filter((t) => !t.outOfService).map((t) => t.tableId).sort(byId);

  const kept: GroupTableAssignment[] = [];
  const open: GroupForTable[] = [];
  for (const g of groups) {
    if (g.tableId) {
      kept.push({ groupId: g.groupId, tableId: g.tableId });
      if (load.has(g.tableId)) load.set(g.tableId, load.get(g.tableId)! + Math.max(0, g.matchCount));
    } else {
      open.push(g);
    }
  }

  open.sort(
    (a, b) =>
      b.matchCount - a.matchCount ||
      a.divisionOrder - b.divisionOrder ||
      a.groupNumber - b.groupNumber ||
      byId(a.groupId, b.groupId),
  );

  const placed: GroupTableAssignment[] = [];
  for (const g of open) {
    let best: string | null = null;
    for (const id of inService) {
      if (best === null || load.get(id)! < load.get(best)!) best = id;
    }
    if (best !== null) load.set(best, load.get(best)! + Math.max(0, g.matchCount));
    placed.push({ groupId: g.groupId, tableId: best });
  }

  return [...kept, ...placed];
}

/**
 * The order in which a table plays its matches (RUL-012 item 2): every match of its first group in
 * Berger order (round by round, RUL-004), then every match of the next group, never interleaved. The
 * groups are given in the order the table plays them.
 */
export function tableMatchOrder(groupsInPlayOrder: readonly GroupFixtures[]): readonly ScheduledMatch[] {
  const order: ScheduledMatch[] = [];
  for (const gf of groupsInPlayOrder) {
    gf.rounds.forEach((round, r) => {
      round.forEach((pair, m) => {
        order.push({
          divisionId: gf.divisionId,
          groupId: gf.groupId,
          roundIndex: r,
          matchIndex: m,
          player1: pair[0],
          player2: pair[1],
        });
      });
    });
  }
  return order;
}

/**
 * The next matches of a table's queue (RUL-012 item 5): the first matches of its play order that are
 * not already queued, up to its depth counting what is queued. The rest of its groups wait behind the
 * queue, not in it. A table out of service gets none.
 */
export function nextQueueMatches<M>(
  waiting: readonly M[],
  queuedCount: number,
  depth: number,
  outOfService = false,
): readonly M[] {
  if (outOfService) return [];
  const room = Math.max(0, Math.floor(depth) - Math.max(0, queuedCount));
  return waiting.slice(0, room);
}

/** A table as a table that runs out of matches sees it (RUL-012 item 6). */
export interface TableGroupsState {
  readonly tableId: string;
  readonly outOfService?: boolean;
  /** Matches still to play on the table (RUL-012 item 1 Default). */
  readonly load: number;
  /** The groups recorded on this table, in the order it plays them; the first is the one it plays now. */
  readonly groupIds: readonly string[];
}

/** How far a group has got. */
export interface GroupProgress {
  readonly groupId: string;
  /** A match of the group is in play or finished (RUL-012 item 6 Default). */
  readonly started: boolean;
  /** Matches of the group not finished yet. */
  readonly matchesLeft: number;
}

/** A group match not finished yet, in the group's Berger order. */
export interface GroupMatchState {
  readonly matchId: string;
  readonly groupId: string;
  /** Position in the group's Berger order (round by round); lower plays first. */
  readonly order: number;
  readonly player1Key: string;
  readonly player2Key: string;
  /** `waiting`: not in any queue yet; `queued`: in a table's queue, not called. */
  readonly state: 'waiting' | 'queued' | 'called' | 'in_play';
  /** The table whose queue holds it, when queued, called or in play. */
  readonly tableId?: string | null;
  /**
   * When it starts where it is now, in match slots from now (0: in play or starting now, 1: next, ...);
   * absent while waiting. A match the free table takes for its slot k must not share a player with a
   * match that stays elsewhere at slot k (RUL-012 item 3).
   */
  readonly slot?: number;
}

export type FreeTableWork =
  /** A whole group that had not started moves to the free table (it becomes the group's table). */
  | { readonly kind: 'take_group'; readonly groupId: string; readonly fromTableId: string }
  /** No group was waiting: the free table takes these ready matches of a group in play, which is then played on two tables. */
  | { readonly kind: 'share_group'; readonly groupId: string; readonly fromTableId: string; readonly matchIds: readonly string[] }
  /** Nothing can be taken now. */
  | { readonly kind: 'none' };

/**
 * What a table that has run out of matches takes (RUL-012 item 6). The caller decides that the table
 * has run out: its queue is empty and its groups have nothing left to deal; the same applies to a table
 * that is new or comes back into service.
 *
 * 1. A whole group that has not started and waits behind another group on its table (never the group
 *    a table plays now): from the in-service table with the highest load (ties: the lower table id),
 *    the last such group in that table's order.
 * 2. Otherwise a group in play at another in-service table is shared: the started group with the most
 *    matches left (ties: the lower table id of its table, then the group id). The free table takes its
 *    next matches in Berger order, waiting or queued (never called or in play), skipping a match whose
 *    player is busy (`busyPlayerKeys`: in play or called anywhere) or is in a match that stays at
 *    another table in the same slot (`slot`), up to `depth`. From another table's queue it takes a match
 *    only while that table keeps at least as many waiting matches as the free table has taken, so the two
 *    never take the same matches back and forth. A group with no
 *    match that can be taken is passed over for the next one.
 * 3. Otherwise nothing.
 */
export function takeWorkForFreeTable(input: {
  readonly freeTableId: string;
  readonly depth: number;
  readonly tables: readonly TableGroupsState[];
  readonly groups: readonly GroupProgress[];
  readonly matches: readonly GroupMatchState[];
  readonly busyPlayerKeys: readonly string[];
}): FreeTableWork {
  const progress = new Map(input.groups.map((g) => [g.groupId, g]));
  const others = input.tables.filter((t) => t.tableId !== input.freeTableId && !t.outOfService);

  // 1. a whole group waiting behind another group
  const donors = [...others].sort((a, b) => b.load - a.load || byId(a.tableId, b.tableId));
  for (const t of donors) {
    for (let i = t.groupIds.length - 1; i >= 1; i--) {
      const g = progress.get(t.groupIds[i]);
      if (g && !g.started && g.matchesLeft > 0) return { kind: 'take_group', groupId: g.groupId, fromTableId: t.tableId };
    }
  }

  // 2. share a group in play
  const room = Math.max(0, Math.floor(input.depth));
  if (room === 0) return { kind: 'none' };
  const inPlay: { groupId: string; tableId: string; left: number }[] = [];
  for (const t of others) {
    for (const id of t.groupIds) {
      const g = progress.get(id);
      if (g && g.started && g.matchesLeft > 0) inPlay.push({ groupId: id, tableId: t.tableId, left: g.matchesLeft });
    }
  }
  inPlay.sort((a, b) => b.left - a.left || byId(a.tableId, b.tableId) || byId(a.groupId, b.groupId));
  const busy = new Set(input.busyPlayerKeys);
  // Matches waiting in each table's queue (queued or called): the free table never leaves another table with
  // fewer than it takes itself, so that table does not run out in turn and take them back.
  const queueSize = new Map<string, number>();
  for (const m of input.matches) {
    if (m.tableId && (m.state === 'queued' || m.state === 'called')) queueSize.set(m.tableId, (queueSize.get(m.tableId) ?? 0) + 1);
  }
  for (const g of inPlay) {
    const taken: string[] = [];
    const candidates = input.matches
      .filter((m) => m.groupId === g.groupId && (m.state === 'waiting' || m.state === 'queued'))
      .sort((a, b) => a.order - b.order);
    const takenIds = new Set<string>();
    for (const m of candidates) {
      if (taken.length >= room) break;
      if (busy.has(m.player1Key) || busy.has(m.player2Key)) continue;
      const slot = taken.length;
      const clash = input.matches.some(
        (o) => o.matchId !== m.matchId && !takenIds.has(o.matchId) && o.slot === slot &&
          [o.player1Key, o.player2Key].some((k) => k === m.player1Key || k === m.player2Key),
      );
      if (clash) continue;
      const from = m.state === 'queued' ? m.tableId : null;
      const fromCount = from ? (queueSize.get(from) ?? 0) - [...takenIds].filter((id) => input.matches.find((x) => x.matchId === id)?.tableId === from).length : 0;
      if (from && fromCount - 1 < taken.length + 1) continue;
      taken.push(m.matchId);
      takenIds.add(m.matchId);
    }
    if (taken.length > 0) return { kind: 'share_group', groupId: g.groupId, fromTableId: g.tableId, matchIds: taken };
  }
  return { kind: 'none' };
}
