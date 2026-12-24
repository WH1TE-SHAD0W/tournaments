import {
  allocateMatchesToTables,
  assignGroupsToTables,
  takeWorkForFreeTable,
} from '@tournaments/rules';
import type { KeyedMatch, PlayerBusyWindow, TableState, GroupMatchState, TableGroupsState } from '@tournaments/rules';

/**
 * The in-memory plan of one refill (RUL-012, TAB-002, TAB-007): which table each group plays on, and
 * which matches go into which queue. It only calls the pure rules functions on data the service has
 * read; the service writes the result. No I/O, no clock (the caller passes `now`).
 */

export interface PlanTable {
  id: string;
  outOfService: boolean;
}

export type PlanStatus = 'scheduled' | 'called' | 'in_play';

/** A match that is on a table (scheduled, called or in play) or waiting in the pool (scheduled, no table). */
export interface PlanMatch {
  id: string;
  divisionId: string;
  /** Null for a bracket match or a tie decider. */
  groupId: string | null;
  round: number;
  playerAId: string | null;
  playerBId: string | null;
  status: PlanStatus;
  tableId: string | null;
  queuePosition: number | null;
}

/** A group of a division in its group stage that still has matches to play. */
export interface PlanGroup {
  id: string;
  divisionId: string;
  /** Position of its division (division id order) and of the group in it (name order), for ties. */
  divisionOrder: number;
  groupNumber: number;
  /** The table recorded on the group (`groups.table_id`), or null. */
  tableId: string | null;
  /** When the group got its table (ms); a table plays its groups in this order (RUL-012 item 2 Default). */
  assignedAt: number;
  /** A match of the group is in play or finished (RUL-012 item 6 Default). */
  started: boolean;
  /** Its matches not finished yet, in Berger order (RUL-004): the ids. */
  bergerOrder: readonly string[];
}

export interface GroupTableChange {
  groupId: string;
  fromTableId: string | null;
  toTableId: string;
  reason: 'assign' | 'take';
  /** Stored as the group's `updated_at`: the order in which a table plays its groups. */
  assignedAt: number;
}

export interface MatchMove {
  matchId: string;
  fromTableId: string | null;
  fromQueuePosition: number | null;
  toTableId: string | null;
  toQueuePosition: number | null;
  /** deal: from the pool; take: its group moved to a table that ran out; share: taken by a table that ran out. */
  reason: 'deal' | 'take' | 'share';
}

export interface DealPlan {
  groupChanges: GroupTableChange[];
  moves: MatchMove[];
}

const MAX_ROUNDS = 64;

export function planDeal(input: {
  tables: readonly PlanTable[];
  /** Matches on the tables and dealable matches in the pool (both players known). */
  matches: readonly PlanMatch[];
  /** Tie deciders and bracket matches in the pool, in dealing order (BRK-003 item 2, BRK-004 item 3). */
  playoffOrder: readonly string[];
  groups: readonly PlanGroup[];
  depth: number;
  minutes: number;
  now: number;
  /** Only assign groups to tables; deal nothing (tap-to-confirm holds the deal, TAB-003 item 4). */
  assignOnly?: boolean;
  /** Matches the admin has just placed (TAB-004, TAB-007 item 6): a table that runs out never takes them. */
  keepMatchIds?: readonly string[];
  /** Groups the admin has just moved (TAB-007 item 3): a table that runs out never takes or shares them in this deal. */
  keepGroupIds?: readonly string[];
}): DealPlan {
  const tables = [...input.tables].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const inService = tables.filter((t) => !t.outOfService);
  const inServiceIds = new Set(inService.map((t) => t.id));
  const cur = new Map(input.matches.map((m) => [m.id, { ...m }]));
  const byId = new Map(input.matches.map((m) => [m.id, m]));
  const groups = new Map(input.groups.map((g) => [g.id, { ...g }]));
  const reason = new Map<string, MatchMove['reason']>();
  const groupChanges: GroupTableChange[] = [];
  let stamp = input.now;
  const keep = new Set(input.keepMatchIds ?? []);
  const keepGroups = new Set(input.keepGroupIds ?? []);

  const nextPos = new Map<string, number>();
  for (const t of tables) {
    nextPos.set(t.id, Math.max(0, ...input.matches.filter((m) => m.tableId === t.id).map((m) => m.queuePosition ?? 0)) + 1);
  }
  const onTable = (tableId: string) =>
    [...cur.values()]
      .filter((m) => m.tableId === tableId)
      .sort((x, y) => Number(y.status === 'in_play') - Number(x.status === 'in_play') || (x.queuePosition ?? 0) - (y.queuePosition ?? 0) || (x.id < y.id ? -1 : 1));
  const queued = (tableId: string) => onTable(tableId).filter((m) => m.status !== 'in_play').length;
  const pool = (groupId: string) =>
    (groups.get(groupId)?.bergerOrder ?? []).map((id) => cur.get(id)).filter((m): m is PlanMatch => !!m && m.tableId === null);
  const left = (g: PlanGroup) => g.bergerOrder.length;
  const tableState = (t: PlanTable): TableState => {
    const here = onTable(t.id);
    return { tableId: t.id, freeAtMinute: here.length * input.minutes, queuedCount: here.filter((m) => m.status !== 'in_play').length, outOfService: t.outOfService };
  };
  const busyWindows = (): PlayerBusyWindow[] => {
    const out: PlayerBusyWindow[] = [];
    for (const t of tables) {
      onTable(t.id).forEach((m, rank) => {
        for (const p of [m.playerAId, m.playerBId]) if (p) out.push({ playerKey: p, startMinute: rank * input.minutes, endMinute: (rank + 1) * input.minutes });
      });
    }
    return out;
  };
  const keyed = (m: PlanMatch, i: number): KeyedMatch => ({
    divisionId: m.divisionId, groupId: m.groupId ?? '', roundIndex: m.round, matchIndex: i, player1: 0, player2: 0,
    player1Key: m.playerAId as string, player2Key: m.playerBId as string,
  });
  /** RUL-012 item 2 Default: started (or already dealt here) first, then the order the groups got the table. */
  const playOrder = (tableId: string): PlanGroup[] =>
    [...groups.values()]
      .filter((g) => g.tableId === tableId && left(g) > 0)
      .map((g) => ({ g, rank: g.started || onTable(tableId).some((m) => m.groupId === g.id) ? 0 : 1 }))
      .sort((a, b) =>
        a.rank - b.rank || a.g.assignedAt - b.g.assignedAt || left(b.g) - left(a.g) ||
        a.g.divisionOrder - b.g.divisionOrder || a.g.groupNumber - b.g.groupNumber || (a.g.id < b.g.id ? -1 : 1))
      .map((x) => x.g);
  const place = (matchId: string, tableId: string) => {
    const m = cur.get(matchId) as PlanMatch;
    const pos = nextPos.get(tableId) as number;
    nextPos.set(tableId, pos + 1);
    m.tableId = tableId;
    m.queuePosition = pos;
    m.status = 'scheduled';
  };

  // 1. Every group with matches left and no table in service gets one (RUL-012 item 1, TAB-007 items 1 and 7).
  const live = [...groups.values()].filter((g) => left(g) > 0);
  const liveIds = new Set(live.map((g) => g.id));
  const outside = new Map<string, number>();
  for (const m of cur.values()) {
    if (m.tableId && (!m.groupId || !liveIds.has(m.groupId))) outside.set(m.tableId, (outside.get(m.tableId) ?? 0) + 1);
  }
  // TAB-001 item 3 Default: the groups of a table out of service move one by one, in the order they stood on
  // it (started first), each to the in-service table with the lowest load then (ties: the lower table id),
  // so they spread; each goes behind the groups already on its new table.
  const load = new Map(inService.map((t) => [t.id, outside.get(t.id) ?? 0]));
  for (const g of live) if (g.tableId && load.has(g.tableId)) load.set(g.tableId, (load.get(g.tableId) ?? 0) + left(g));
  const outOfServiceIds = tables.filter((t) => t.outOfService).map((t) => t.id).sort();
  for (const g of outOfServiceIds.flatMap((id) => playOrder(id))) {
    const target = [...load.entries()].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1))[0];
    if (!target) break;
    stamp += 1;
    groupChanges.push({ groupId: g.id, fromTableId: g.tableId, toTableId: target[0], reason: 'assign', assignedAt: stamp });
    g.tableId = target[0];
    g.assignedAt = stamp;
    load.set(target[0], target[1] + left(g));
  }
  const assignment = assignGroupsToTables(
    live.map((g) => ({
      groupId: g.id, divisionOrder: g.divisionOrder, groupNumber: g.groupNumber, matchCount: left(g),
      tableId: g.tableId && inServiceIds.has(g.tableId) ? g.tableId : null,
    })),
    tables.map((t) => ({ tableId: t.id, outOfService: t.outOfService, load: outside.get(t.id) ?? 0 })),
  );
  for (const a of assignment) {
    const g = groups.get(a.groupId) as PlanGroup;
    if (a.tableId === null || a.tableId === g.tableId) continue;
    groupChanges.push({ groupId: g.id, fromTableId: g.tableId, toTableId: a.tableId, reason: 'assign', assignedAt: stamp });
    g.tableId = a.tableId;
    g.assignedAt = stamp;
  }
  if (input.assignOnly) return { groupChanges, moves: [] };

  for (let round = 0; round < MAX_ROUNDS; round++) {
    // 2. Playoff matches go ahead, each to the table free soonest (RUL-012 item 7).
    const playoffs = input.playoffOrder.map((id) => cur.get(id)).filter((m): m is PlanMatch => !!m && m.tableId === null);
    if (playoffs.length > 0) {
      const order = playoffs.map(keyed);
      const { allocated } = allocateMatchesToTables(order, tables.map(tableState), input.minutes, input.depth, { playerBusy: busyWindows() });
      for (const a of allocated) place(playoffs[order.indexOf(a.match)].id, a.tableId);
    }

    // 3. Each table fills its queue from its own groups, one group after another (RUL-012 items 2, 5).
    for (let changed = true; changed; ) {
      changed = false;
      for (const t of inService) {
        if (queued(t.id) >= input.depth) continue;
        const current = playOrder(t.id).find((g) => pool(g.id).length > 0);
        if (!current) continue;
        const waiting = pool(current.id);
        const order = waiting.map(keyed);
        const { allocated } = allocateMatchesToTables(order, [tableState(t)], input.minutes, input.depth, { playerBusy: busyWindows() });
        for (const a of allocated) {
          place(waiting[order.indexOf(a.match)].id, a.tableId);
          changed = true;
        }
      }
    }

    // 4. A table that has run out takes a waiting group, else ready matches of a group in play (RUL-012 item 6).
    let took = false;
    for (const t of inService) {
      if (queued(t.id) > 0) continue;
      if (playOrder(t.id).some((g) => pool(g.id).length > 0)) continue;
      const slotOf = new Map<string, number>();
      for (const tt of tables) onTable(tt.id).forEach((m, rank) => slotOf.set(m.id, rank));
      const groupMatches: GroupMatchState[] = [];
      const offered = live.filter((g) => !keepGroups.has(g.id));
      for (const g of offered) {
        g.bergerOrder.forEach((id, order) => {
          const m = cur.get(id);
          if (!m || !m.playerAId || !m.playerBId) return;
          // A match the admin has just placed stays where it is: it is offered as if called, so it is never taken.
          const kept = keep.has(m.id) && m.tableId !== null;
          const state: GroupMatchState['state'] =
            m.tableId === null ? 'waiting' : kept ? 'called' : m.status === 'scheduled' ? 'queued' : m.status;
          groupMatches.push({
            matchId: m.id, groupId: g.id, order, player1Key: m.playerAId, player2Key: m.playerBId, state,
            tableId: m.tableId, ...(m.tableId ? { slot: slotOf.get(m.id) } : {}),
          });
        });
      }
      const tableGroups: TableGroupsState[] = tables.map((tt) => {
        const own = playOrder(tt.id);
        return {
          tableId: tt.id,
          outOfService: tt.outOfService,
          load: onTable(tt.id).length + own.reduce((n, g) => n + pool(g.id).length, 0),
          groupIds: own.filter((g) => !keepGroups.has(g.id)).map((g) => g.id),
        };
      });
      const busy = [...cur.values()].filter((m) => m.status === 'in_play' || m.status === 'called').flatMap((m) => [m.playerAId, m.playerBId]).filter((p): p is string => !!p);
      const work = takeWorkForFreeTable({
        freeTableId: t.id,
        depth: input.depth,
        tables: tableGroups,
        groups: offered.map((g) => ({ groupId: g.id, started: g.started, matchesLeft: left(g) })),
        matches: groupMatches,
        busyPlayerKeys: busy,
      });
      if (work.kind === 'take_group') {
        const g = groups.get(work.groupId) as PlanGroup;
        g.assignedAt = ++stamp;
        groupChanges.push({ groupId: g.id, fromTableId: g.tableId, toTableId: t.id, reason: 'take', assignedAt: g.assignedAt });
        g.tableId = t.id;
        // Its matches already queued on the old table leave that queue and are dealt again (called ones stay).
        for (const id of g.bergerOrder) {
          const m = cur.get(id);
          if (m && m.tableId && m.status === 'scheduled') {
            m.tableId = null;
            m.queuePosition = null;
            reason.set(id, 'take');
          }
        }
        took = true;
        break;
      }
      if (work.kind === 'share_group') {
        for (const id of work.matchIds) {
          place(id, t.id);
          reason.set(id, 'share');
        }
        took = true;
        break;
      }
    }
    if (!took) break;
  }

  const moves: MatchMove[] = [];
  for (const m of cur.values()) {
    const before = byId.get(m.id) as PlanMatch;
    if (m.tableId === before.tableId && m.queuePosition === before.queuePosition) continue;
    moves.push({
      matchId: m.id,
      fromTableId: before.tableId,
      fromQueuePosition: before.queuePosition,
      toTableId: m.tableId,
      toQueuePosition: m.queuePosition,
      reason: reason.get(m.id) ?? 'deal',
    });
  }
  // Writes in a stable order: by table, then queue position; matches going back to the pool last.
  moves.sort((a, b) =>
    (a.toTableId === null ? 1 : 0) - (b.toTableId === null ? 1 : 0) ||
    (a.toTableId ?? '').localeCompare(b.toTableId ?? '') || (a.toQueuePosition ?? 0) - (b.toQueuePosition ?? 0) || a.matchId.localeCompare(b.matchId));
  return { groupChanges, moves };
}
