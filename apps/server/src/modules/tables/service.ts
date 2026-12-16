import type { Db } from '../../lib/db.js';
import { tables, type Table, type NewTable } from './schema.js';
import { matches } from '../scoring/schema.js';
import { eq, count, and, inArray, sql } from 'drizzle-orm';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { auditService } from '../audit/service.js';
import { emitQueueChanged } from '../live/service.js';
import type { DbTransaction } from '../../lib/events.js';
import { divisions } from '../divisions/schema.js';
import { groups, groupMemberships } from '../divisions/group-schema.js';
import { bergerRounds, masterMatchOrder, allocateMatchesToTables } from '@tournaments/rules';
import type { GroupFixtures, TableState, MatchPair } from '@tournaments/rules';

/** Default number of upcoming matches a table queue holds (TAB-002 AC1, RUL-012 AC5). */
export const DEFAULT_QUEUE_DEPTH = 3;
const ASSUMED_MATCH_MINUTES = 15;

export interface DealTableQueuesOptions {
  tournamentId?: string;
  queueDepth?: number;
  actorWho?: string;
}

export interface DealTableQueuesResult {
  assigned: Array<{ matchId: string; tableId: string; queuePosition: number }>;
  affectedTableIds: string[];
}

/**
 * Deals scheduled group matches of every started division into the table queues (TAB-002 AC1, AC3;
 * DIV-008 AC2). The decision is made by the pure RUL-012 functions; this only reads state, calls
 * them and writes the result. Must run inside the caller's transaction: it takes a transaction-scoped
 * advisory lock so two concurrent deals cannot assign the same match, and it emits one `queue`
 * event per affected table in that same transaction.
 */
export async function dealTableQueues(
  tx: DbTransaction,
  options: DealTableQueuesOptions = {},
): Promise<DealTableQueuesResult> {
  const tournamentId = options.tournamentId ?? 'current';
  const depth = options.queueDepth ?? DEFAULT_QUEUE_DEPTH;
  const empty: DealTableQueuesResult = { assigned: [], affectedTableIds: [] };

  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`deal-table-queues:${tournamentId}`}))`);

  const tableRows = await tx.select().from(tables).where(eq(tables.tournamentId, tournamentId));
  if (tableRows.length === 0) return empty;

  const divisionRows = await tx
    .select({ id: divisions.id })
    .from(divisions)
    .where(and(eq(divisions.tournamentId, tournamentId), eq(divisions.stage, 'group_stage')));
  if (divisionRows.length === 0) return empty;
  const divisionIds = divisionRows.map((d) => d.id).sort();

  const matchRows = await tx
    .select()
    .from(matches)
    .where(
      and(
        inArray(matches.divisionId, divisionIds),
        eq(matches.stage, 'group'),
        inArray(matches.status, ['scheduled', 'called', 'in_play']),
      ),
    );

  const queuedByTable = new Map<string, { count: number; maxPos: number }>();
  const inPlayByTable = new Map<string, number>();
  const queuedRows = [] as typeof matchRows;
  const unqueued = [] as typeof matchRows;
  for (const m of matchRows) {
    if (m.tableId === null) {
      if (m.status === 'scheduled') unqueued.push(m);
      continue;
    }
    if (m.status === 'in_play') {
      inPlayByTable.set(m.tableId, (inPlayByTable.get(m.tableId) ?? 0) + 1);
    } else {
      const q = queuedByTable.get(m.tableId) ?? { count: 0, maxPos: 0 };
      q.count += 1;
      q.maxPos = Math.max(q.maxPos, m.queuePosition ?? 0);
      queuedByTable.set(m.tableId, q);
    }
    queuedRows.push(m);
  }

  // Minutes during which a player is already committed (in play now, or queued at a known slot), so a
  // newly dealt match never overlaps another match of the same player (RUL-012 AC2, AC3).
  const windows = new Map<string, Array<[number, number]>>();
  const addWindow = (playerId: string | null, start: number) => {
    if (!playerId) return;
    const list = windows.get(playerId) ?? [];
    list.push([start, start + ASSUMED_MATCH_MINUTES]);
    windows.set(playerId, list);
  };
  for (const m of queuedRows) {
    const ahead = queuedRows.filter(
      (o) => o.tableId === m.tableId && o.status !== 'in_play' && (o.queuePosition ?? 0) < (m.queuePosition ?? 0),
    ).length;
    const start = m.status === 'in_play' ? 0 : ((inPlayByTable.get(m.tableId as string) ?? 0) + ahead) * ASSUMED_MATCH_MINUTES;
    addWindow(m.playerAId, start);
    addWindow(m.playerBId, start);
  }
  const overlaps = (playerId: string | null, start: number) =>
    !!playerId && (windows.get(playerId) ?? []).some(([s, e]) => start < e && s < start + ASSUMED_MATCH_MINUTES);

  const dealable = unqueued.filter((m) => m.groupId && m.playerAId && m.playerBId);
  if (dealable.length === 0) return empty;

  // Rebuild Berger order per group so RUL-012 AC1 (round by round, Berger order within a round) holds.
  const groupIds = [...new Set(dealable.map((m) => m.groupId as string))];
  const groupRows = await tx.select().from(groups).where(inArray(groups.id, groupIds));
  const collator = new Intl.Collator('sk');
  groupRows.sort((a, b) => a.divisionId.localeCompare(b.divisionId) || collator.compare(a.name, b.name) || a.id.localeCompare(b.id));

  const membershipRows = await tx
    .select({ groupId: groupMemberships.groupId, playerId: groupMemberships.playerId, position: groupMemberships.position })
    .from(groupMemberships)
    .where(inArray(groupMemberships.groupId, groupIds))
    .orderBy(groupMemberships.position);

  const rowByKey = new Map<string, (typeof dealable)[number]>();
  for (const m of dealable) rowByKey.set(`${m.groupId}|${m.playerAId}|${m.playerBId}`, m);
  const rowByPosition = new Map<string, (typeof dealable)[number]>();

  const fixtures: GroupFixtures[] = [];
  for (const grp of groupRows) {
    const playerIds = membershipRows.filter((r) => r.groupId === grp.id).map((r) => r.playerId);
    const rounds = bergerRounds(playerIds.length).map((round, roundIndex) => {
      const kept: MatchPair[] = [];
      round.forEach((pair) => {
        const a = playerIds[pair[0] - 1];
        const b = playerIds[pair[1] - 1];
        const row = rowByKey.get(`${grp.id}|${a}|${b}`) ?? rowByKey.get(`${grp.id}|${b}|${a}`);
        if (!row) return;
        rowByPosition.set(`${grp.id}:${roundIndex}:${pair[0]}:${pair[1]}`, row);
        kept.push(pair);
      });
      return kept;
    });
    fixtures.push({ divisionId: grp.divisionId, groupId: grp.id, rounds });
  }

  const order = masterMatchOrder(fixtures);
  if (order.length === 0) return empty;

  const room = new Map<string, number>();
  const tableStates: TableState[] = tableRows
    .slice()
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((t) => {
      const queued = queuedByTable.get(t.id)?.count ?? 0;
      const free = Math.max(0, depth - queued);
      room.set(t.id, free);
      return {
        tableId: t.id,
        freeAtMinute: ((inPlayByTable.get(t.id) ?? 0) + queued) * ASSUMED_MATCH_MINUTES,
        outOfService: t.status === 'out_of_service' || free === 0,
      };
    });

  const { allocated } = allocateMatchesToTables(order, tableStates, ASSUMED_MATCH_MINUTES, depth);

  const nextPos = new Map<string, number>();
  const taken = new Map<string, number>();
  const assigned: DealTableQueuesResult['assigned'] = [];
  for (const a of allocated) {
    // The allocator counts from an empty queue; keep only what still fits next to the existing queue.
    if ((taken.get(a.tableId) ?? 0) >= (room.get(a.tableId) ?? 0)) continue;
    const row = rowByPosition.get(`${a.match.groupId}:${a.match.roundIndex}:${a.match.player1}:${a.match.player2}`);
    if (!row || overlaps(row.playerAId, a.startMinute) || overlaps(row.playerBId, a.startMinute)) continue;
    taken.set(a.tableId, (taken.get(a.tableId) ?? 0) + 1);
    const pos = nextPos.get(a.tableId) ?? (queuedByTable.get(a.tableId)?.maxPos ?? 0) + 1;
    nextPos.set(a.tableId, pos + 1);
    await tx
      .update(matches)
      .set({ tableId: a.tableId, queuePosition: pos, version: sql`${matches.version} + 1`, updatedAt: new Date() })
      .where(and(eq(matches.id, row.id), eq(matches.status, 'scheduled')));
    assigned.push({ matchId: row.id, tableId: a.tableId, queuePosition: pos });
  }

  if (assigned.length === 0) return empty;

  const affectedTableIds = [...new Set(assigned.map((a) => a.tableId))].sort();
  await emitQueueChanged(tx, affectedTableIds);
  for (const a of assigned) {
    await auditService.record(tx as unknown as Db, {
      who: options.actorWho ?? 'system',
      what: 'table.deal_queues',
      matchId: a.matchId,
      before: { tableId: null, queuePosition: null },
      after: { tableId: a.tableId, queuePosition: a.queuePosition },
    });
  }

  return { assigned, affectedTableIds };
}

export const tablesService = {
  dealTableQueues,

  async dealQueues(db: Db, options: DealTableQueuesOptions = {}): Promise<DealTableQueuesResult> {
    return await db.transaction((tx) => dealTableQueues(tx, options));
  },

  async listTables(db: Db, tournamentId = 'current'): Promise<Table[]> {
    return await db.select().from(tables).where(eq(tables.tournamentId, tournamentId));
  },

  async createTable(db: Db, input: NewTable, actorWho = 'admin@tournaments.sk'): Promise<Table> {
    return await db.transaction(async (tx) => {
      const tournId = input.tournamentId || 'current';
      const [countRow] = await tx.select({ count: count() }).from(tables).where(eq(tables.tournamentId, tournId));
      const currentCount = countRow?.count ?? 0;

      if (currentCount >= 10) {
        throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'tournament cannot have more than 10 tables');
      }

      const [created] = await tx.insert(tables).values({
        ...input,
        tournamentId: tournId,
      }).returning();

      await auditService.record(tx as unknown as Db, {
        who: actorWho,
        what: 'table.create',
        before: {},
        after: created as unknown as Record<string, unknown>,
      });

      return created;
    });
  },

  async updateTable(db: Db, id: string, input: { label?: string; status?: 'free' | 'in_play' | 'out_of_service' }, actorWho = 'admin@tournaments.sk'): Promise<Table> {
    return await db.transaction(async (tx) => {
      const [before] = await tx.select().from(tables).where(eq(tables.id, id)).limit(1);
      if (!before) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND);
      }

      const updateData: Record<string, unknown> = {};
      if (input.label !== undefined) updateData.label = input.label;
      if (input.status !== undefined) updateData.status = input.status;

      await tx.update(tables).set(updateData).where(eq(tables.id, id));

      const [after] = await tx.select().from(tables).where(eq(tables.id, id)).limit(1);

      await auditService.record(tx as unknown as Db, {
        who: actorWho,
        what: 'table.update',
        before: before as unknown as Record<string, unknown>,
        after: after as unknown as Record<string, unknown>,
      });

      return after;
    });
  },

  async deleteTable(db: Db, id: string, actorWho = 'admin@tournaments.sk'): Promise<void> {
    return await db.transaction(async (tx) => {
      const [table] = await tx.select().from(tables).where(eq(tables.id, id)).limit(1);
      if (!table) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND);
      }

      const [countRow] = await tx.select({ count: count() }).from(tables).where(eq(tables.tournamentId, table.tournamentId));
      const currentCount = countRow?.count ?? 0;

      if (currentCount <= 4) {
        throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'tournament must have at least 4 tables');
      }

      // Check if table has queued or live match (status in 'scheduled', 'called', 'in_play')
      const queuedOrLiveMatches = await tx.select().from(matches).where(
        eq(matches.tableId, id)
      );
      const activeMatch = queuedOrLiveMatches.some((m) => ['scheduled', 'called', 'in_play'].includes(m.status));
      if (activeMatch) {
        throw new AppError(409, ERROR_CODES.MATCH_LOCKED, 'cannot remove table with queued or live match');
      }

      await tx.delete(tables).where(eq(tables.id, id));

      await auditService.record(tx as unknown as Db, {
        who: actorWho,
        what: 'table.delete',
        before: table as unknown as Record<string, unknown>,
        after: {},
      });
    });
  },
};
