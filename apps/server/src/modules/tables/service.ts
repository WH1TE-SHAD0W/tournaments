import type { Db } from '../../lib/db.js';
import { randomUUID } from 'node:crypto';
import { tables, type Table } from './schema.js';
import type { CreateTableInput, UpdateTableInput } from './validation.js';
import { matches } from '../scoring/schema.js';
import { eq, count, and, inArray, isNull, sql } from 'drizzle-orm';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { auditService } from '../audit/service.js';
import { tournaments } from '../tournament/schema.js';
import { resolveQueueDepth } from '../tournament/validation.js';
import { emitQueueChanged, emitTableStatusChanged } from '../live/service.js';
import type { DbTransaction } from '../../lib/events.js';
import { divisions } from '../divisions/schema.js';
import { groups, groupMemberships } from '../divisions/group-schema.js';
import { bergerRounds, masterMatchOrder, allocateMatchesToTables } from '@tournaments/rules';
import type { GroupFixtures, TableState, MatchPair, KeyedMatch, PlayerBusyWindow } from '@tournaments/rules';

const ASSUMED_MATCH_MINUTES = 15;

export interface DealTableQueuesOptions {
  tournamentId?: string;
  queueDepth?: number;
  actorWho?: string;
  /** Set to false when the caller sends the queue events itself (one batch for all tables). Default true. */
  announce?: boolean;
}

export interface DealTableQueuesResult {
  assigned: Array<{ matchId: string; tableId: string; queuePosition: number }>;
  affectedTableIds: string[];
}

/**
 * Takes the transaction-scoped advisory lock that serialises every change to a tournament's table
 * queues. Callers that also update table rows (or the tournament row) must call this, or
 * `refillTableQueues`, BEFORE touching those rows: a deal holding the lock updates table rows
 * (event sequence), so a caller that holds a row lock and then waits for the advisory lock can
 * deadlock with it. Taking it twice in one transaction is harmless.
 */
export async function lockTableQueues(tx: DbTransaction, tournamentId = 'current'): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`deal-table-queues:${tournamentId}`}))`);
}

/**
 * Refills every table queue up to the tournament's queue depth setting (TAB-003 AC1) by dealing the
 * next matches of the master order (TAB-002 AC1, AC3; DIV-008 AC2). The decision is made by the
 * pure RUL-012 functions; this only reads state, calls them and writes the result.
 *
 * Must run inside the caller's transaction. It takes the advisory lock (see `lockTableQueues`), so
 * callers must take the lock, or call this, before they touch table rows. It emits one `queue`
 * event per affected table in that same transaction. Other modules call it when a queue gains
 * room: a finished match, walkover or retirement (#324), a withdrawal, a table back in service.
 */
export async function refillTableQueues(
  tx: DbTransaction,
  options: DealTableQueuesOptions = {},
): Promise<DealTableQueuesResult> {
  const tournamentId = options.tournamentId ?? 'current';
  const empty: DealTableQueuesResult = { assigned: [], affectedTableIds: [] };

  await lockTableQueues(tx, tournamentId);

  const [tournament] = await tx.select({ settings: tournaments.settings }).from(tournaments).where(eq(tournaments.id, tournamentId)).limit(1);
  const depth = options.queueDepth ?? resolveQueueDepth(tournament?.settings);

  const tableRows = await tx.select().from(tables).where(eq(tables.tournamentId, tournamentId));
  if (tableRows.length === 0) return empty;
  const tableIds = tableRows.map((t) => t.id);

  // Everything already on a table, whatever its stage, occupies it and its players.
  const onTables = await tx
    .select()
    .from(matches)
    .where(and(inArray(matches.tableId, tableIds), inArray(matches.status, ['scheduled', 'called', 'in_play'])));

  const divisionRows = await tx
    .select({ id: divisions.id })
    .from(divisions)
    .where(and(eq(divisions.tournamentId, tournamentId), eq(divisions.stage, 'group_stage')));
  if (divisionRows.length === 0) return empty;
  const divisionIds = divisionRows.map((d) => d.id).sort();

  const unqueued = await tx
    .select()
    .from(matches)
    .where(
      and(
        inArray(matches.divisionId, divisionIds),
        eq(matches.stage, 'group'),
        eq(matches.status, 'scheduled'),
        isNull(matches.tableId),
      ),
    );
  const dealable = unqueued.filter((m) => m.groupId && m.playerAId && m.playerBId);
  if (dealable.length === 0) return empty;

  // Table state and the minutes each player is already committed (in play first, then queue order).
  const busy: PlayerBusyWindow[] = [];
  const tableStates: TableState[] = tableRows
    .slice()
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((t) => {
      const active = onTables
        .filter((m) => m.tableId === t.id)
        .sort((x, y) => Number(y.status === 'in_play') - Number(x.status === 'in_play') || (x.queuePosition ?? 0) - (y.queuePosition ?? 0));
      active.forEach((m, rank) => {
        for (const pid of [m.playerAId, m.playerBId]) {
          if (pid) busy.push({ playerKey: pid, startMinute: rank * ASSUMED_MATCH_MINUTES, endMinute: (rank + 1) * ASSUMED_MATCH_MINUTES });
        }
      });
      return {
        tableId: t.id,
        freeAtMinute: active.length * ASSUMED_MATCH_MINUTES,
        queuedCount: active.filter((m) => m.status !== 'in_play').length,
        outOfService: t.status === 'out_of_service',
      };
    });

  // Master order from the stored round (so later membership changes never reorder matches); inside a
  // round, Berger order from the current memberships, then id, so it is deterministic.
  const groupIds = [...new Set(dealable.map((m) => m.groupId as string))];
  const groupRows = await tx.select().from(groups).where(inArray(groups.id, groupIds));
  const collator = new Intl.Collator('sk');
  groupRows.sort((a, b) => a.divisionId.localeCompare(b.divisionId) || collator.compare(a.name, b.name) || a.id.localeCompare(b.id));
  const membershipRows = await tx
    .select({ groupId: groupMemberships.groupId, playerId: groupMemberships.playerId })
    .from(groupMemberships)
    .where(inArray(groupMemberships.groupId, groupIds))
    .orderBy(groupMemberships.position);

  const fixtures: GroupFixtures[] = [];
  const rowByKey = new Map<string, (typeof dealable)[number]>();
  for (const grp of groupRows) {
    const playerIds = membershipRows.filter((r) => r.groupId === grp.id).map((r) => r.playerId);
    const bergerIndex = new Map<string, number>();
    // A group with fewer than two current members has no Berger order; its rows fall back to id order.
    (playerIds.length >= 2 ? bergerRounds(playerIds.length) : []).forEach((round, r) =>
      round.forEach((pair, i) => {
        bergerIndex.set(`${r + 1}|${playerIds[pair[0] - 1]}|${playerIds[pair[1] - 1]}`, i);
        bergerIndex.set(`${r + 1}|${playerIds[pair[1] - 1]}|${playerIds[pair[0] - 1]}`, i);
      }),
    );
    const mine = dealable.filter((m) => m.groupId === grp.id);
    const maxRound = Math.max(...mine.map((m) => m.round));
    const rounds: MatchPair[][] = [];
    for (let r = 1; r <= maxRound; r++) {
      const inRound = mine
        .filter((m) => m.round === r)
        .sort(
          (x, y) =>
            (bergerIndex.get(`${r}|${x.playerAId}|${x.playerBId}`) ?? Number.MAX_SAFE_INTEGER) -
              (bergerIndex.get(`${r}|${y.playerAId}|${y.playerBId}`) ?? Number.MAX_SAFE_INTEGER) ||
            x.id.localeCompare(y.id),
        );
      // Synthetic unique pair numbers; the rows are mapped back by group, round and these numbers.
      rounds.push(
        inRound.map((m, i) => {
          rowByKey.set(`${grp.id}:${r - 1}:${i * 2 + 1}`, m);
          return [i * 2 + 1, i * 2 + 2] as MatchPair;
        }),
      );
    }
    fixtures.push({ divisionId: grp.divisionId, groupId: grp.id, rounds });
  }

  const order: KeyedMatch[] = [];
  const rowOf = new Map<KeyedMatch, (typeof dealable)[number]>();
  for (const sm of masterMatchOrder(fixtures)) {
    const row = rowByKey.get(`${sm.groupId}:${sm.roundIndex}:${sm.player1}`);
    if (!row) continue;
    const keyed: KeyedMatch = { ...sm, player1Key: row.playerAId as string, player2Key: row.playerBId as string };
    order.push(keyed);
    rowOf.set(keyed, row);
  }

  const { allocated } = allocateMatchesToTables(order, tableStates, ASSUMED_MATCH_MINUTES, depth, { playerBusy: busy });

  const nextPos = new Map<string, number>();
  for (const t of tableRows) {
    nextPos.set(t.id, Math.max(0, ...onTables.filter((m) => m.tableId === t.id).map((m) => m.queuePosition ?? 0)) + 1);
  }
  const assigned: DealTableQueuesResult['assigned'] = [];
  for (const a of allocated) {
    const row = rowOf.get(a.match);
    if (!row) continue;
    const pos = nextPos.get(a.tableId) as number;
    const updated = await tx
      .update(matches)
      .set({ tableId: a.tableId, queuePosition: pos, version: sql`${matches.version} + 1`, updatedAt: new Date() })
      .where(and(eq(matches.id, row.id), eq(matches.status, 'scheduled'), isNull(matches.tableId)))
      .returning({ id: matches.id });
    if (updated.length === 0) continue;
    nextPos.set(a.tableId, pos + 1);
    assigned.push({ matchId: row.id, tableId: a.tableId, queuePosition: pos });
  }

  if (assigned.length === 0) return empty;

  const affectedTableIds = [...new Set(assigned.map((a) => a.tableId))].sort();
  if (options.announce !== false) await emitQueueChanged(tx, affectedTableIds);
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
  refillTableQueues,
  lockTableQueues,

  async dealQueues(db: Db, options: DealTableQueuesOptions = {}): Promise<DealTableQueuesResult> {
    return await db.transaction((tx) => refillTableQueues(tx, options));
  },

  async listTables(db: Db, tournamentId = 'current'): Promise<Table[]> {
    return await db.select().from(tables).where(eq(tables.tournamentId, tournamentId));
  },

  async createTable(db: Db, input: CreateTableInput, actorWho = 'admin@tournaments.sk'): Promise<Table> {
    return await db.transaction(async (tx) => {
      const tournId = input.tournamentId || 'current';
      await lockTableQueues(tx, tournId);
      const [countRow] = await tx.select({ count: count() }).from(tables).where(eq(tables.tournamentId, tournId));
      const currentCount = countRow?.count ?? 0;

      if (currentCount >= 10) {
        throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'tableCount');
      }

      const [created] = await tx.insert(tables).values({
        id: randomUUID(),
        tournamentId: tournId,
        label: input.label,
        status: input.status,
      }).returning();

      await auditService.record(tx as unknown as Db, {
        who: actorWho,
        what: 'table.create',
        before: {},
        after: created as unknown as Record<string, unknown>,
      });

      // A new empty table has room in its queue (TAB-003 AC1).
      await refillTableQueues(tx, { tournamentId: tournId, actorWho });

      // Return the row as it is after the refill (its event sequence may have moved).
      const [current] = await tx.select().from(tables).where(eq(tables.id, created.id)).limit(1);
      return current ?? created;
    });
  },

  async updateTable(db: Db, id: string, input: UpdateTableInput, actorWho = 'admin@tournaments.sk'): Promise<Table> {
    return await db.transaction(async (tx) => {
      const [found] = await tx.select().from(tables).where(eq(tables.id, id)).limit(1);
      if (!found) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND);
      }

      // Take the queue lock before the first table-row write (see lockTableQueues), then read the
      // table again: it may have changed or been deleted while we waited for the lock.
      await lockTableQueues(tx, found.tournamentId);
      const [before] = await tx.select().from(tables).where(eq(tables.id, id)).limit(1);
      if (!before) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND);
      }

      // Until #301 re-deals a table's queue, a table with queued matches cannot be taken out of service.
      if (input.status === 'out_of_service' && before.status !== 'out_of_service') {
        const queued = await tx
          .select({ id: matches.id })
          .from(matches)
          .where(and(eq(matches.tableId, id), inArray(matches.status, ['scheduled', 'called'])))
          .limit(1);
        if (queued.length > 0) throw new AppError(409, ERROR_CODES.INVALID_STATE, 'status');
      }

      const updateData: Record<string, unknown> = {};
      if (input.label !== undefined) updateData.label = input.label;
      if (input.status !== undefined) updateData.status = input.status;

      await tx.update(tables).set(updateData).where(eq(tables.id, id));

      const [updated] = await tx.select().from(tables).where(eq(tables.id, id)).limit(1);

      await auditService.record(tx as unknown as Db, {
        who: actorWho,
        what: 'table.update',
        before: before as unknown as Record<string, unknown>,
        after: updated as unknown as Record<string, unknown>,
      });

      if (updated.label !== before.label || updated.status !== before.status) {
        await emitTableStatusChanged(tx, id);
      }

      // A table back in service has room in its queue (TAB-003 AC1).
      if (before.status === 'out_of_service' && updated.status !== 'out_of_service') {
        await refillTableQueues(tx, { tournamentId: updated.tournamentId, actorWho });
      }

      const [after] = await tx.select().from(tables).where(eq(tables.id, id)).limit(1);
      return after;
    });
  },

  async deleteTable(db: Db, id: string, actorWho = 'admin@tournaments.sk'): Promise<void> {
    return await db.transaction(async (tx) => {
      const [found] = await tx.select().from(tables).where(eq(tables.id, id)).limit(1);
      if (!found) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND);
      }
      await lockTableQueues(tx, found.tournamentId);
      const [table] = await tx.select().from(tables).where(eq(tables.id, id)).limit(1);
      if (!table) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND);
      }

      const [countRow] = await tx.select({ count: count() }).from(tables).where(eq(tables.tournamentId, table.tournamentId));
      const currentCount = countRow?.count ?? 0;

      if (currentCount <= 4) {
        throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'tableCount');
      }

      // Check if table has queued or live match (status in 'scheduled', 'called', 'in_play')
      const queuedOrLiveMatches = await tx.select().from(matches).where(
        eq(matches.tableId, id)
      );
      const activeMatch = queuedOrLiveMatches.some((m) => ['scheduled', 'called', 'in_play'].includes(m.status));
      if (activeMatch) {
        throw new AppError(409, ERROR_CODES.MATCH_LOCKED, 'tableId');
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
