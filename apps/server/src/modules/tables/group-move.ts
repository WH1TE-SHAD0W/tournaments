import { compareDivisions, poolDivisionName } from '@tournaments/rules';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { auditService } from '../audit/service.js';
import { emitQueueChanged } from '../live/service.js';
import { divisions } from '../divisions/schema.js';
import { groups } from '../divisions/group-schema.js';
import { matches } from '../scoring/schema.js';
import { nextMatchVersion } from '../scoring/service.js';
import { tables } from './schema.js';
import { lockTableQueues, refillTableQueues } from './service.js';
import { QueueChangeRefusedError } from './queue-service.js';
import type { GroupMoveInput } from './validation.js';
import { currentTournamentId } from '../../lib/current-tournament.js';

/** A group has started once one of its matches is in play or finished (RUL-012 item 6 Default). */
const STARTED = ['in_play', 'completed', 'walkover', 'retired'] as const;
/** Matches still to play. */
const UNFINISHED = ['scheduled', 'called', 'in_play'] as const;

export interface GroupMoveResult {
  /** False when the group already played on that table: nothing was written and no event was sent. */
  changed: boolean;
  groupId: string;
  tableId: string;
  affectedTableIds: string[];
}

/**
 * The admin moves a whole group to another in-service table before it has started (TAB-007 items 3 and 4).
 * `fromTableId` is the table the admin saw the group on; if it has moved since, the move is 409 STALE_VERSION.
 * Its queued matches leave the old queue (a called match loses its call), the group goes behind the groups already
 * on the new table, both queues refill, one audit entry `group.move` is written and every affected table gets one
 * `queue` event (item 5). The refill never hands the moved group straight back to a table that runs out.
 */
export async function moveGroup(
  db: Db,
  input: GroupMoveInput,
  actorWho = 'admin@tournaments.sk',
  tournamentIdInput?: string,
): Promise<GroupMoveResult> {
  return db.transaction(async (tx) => {
    const tournamentId = tournamentIdInput ?? (await currentTournamentId(tx));
    await lockTableQueues(tx, tournamentId);

    const [group] = await tx
      .select({ id: groups.id, tableId: groups.tableId, tournamentId: divisions.tournamentId })
      .from(groups)
      .innerJoin(divisions, eq(divisions.id, groups.divisionId))
      .where(eq(groups.id, input.groupId))
      .limit(1);
    if (!group || group.tournamentId !== tournamentId) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'groupId');

    const [target] = await tx
      .select()
      .from(tables)
      .where(and(eq(tables.id, input.toTableId), eq(tables.tournamentId, tournamentId)))
      .limit(1);
    if (!target) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'toTableId');

    if (group.tableId !== input.fromTableId) throw new AppError(409, ERROR_CODES.STALE_VERSION, 'fromTableId');
    if (input.toTableId === group.tableId) return { changed: false, groupId: group.id, tableId: input.toTableId, affectedTableIds: [] };
    if (target.status === 'out_of_service') throw new QueueChangeRefusedError({ code: 'table_out_of_service', tableId: target.id });

    const groupMatches = await tx.select().from(matches).where(eq(matches.groupId, group.id));
    if (groupMatches.some((m) => (STARTED as readonly string[]).includes(m.status))) {
      throw new QueueChangeRefusedError({ code: 'group_started', groupId: group.id });
    }

    // Its queued matches leave their queues; a called one loses its call.
    const released = await tx
      .update(matches)
      .set({ tableId: null, queuePosition: null, status: 'scheduled', version: nextMatchVersion })
      .where(and(eq(matches.groupId, group.id), isNotNull(matches.tableId), inArray(matches.status, ['scheduled', 'called'])))
      .returning({ id: matches.id });
    const oldTables = new Set(groupMatches.filter((m) => m.tableId && released.some((r) => r.id === m.id)).map((m) => m.tableId as string));

    // The group goes behind the groups already on its new table: a table plays its groups in the order they got it.
    await tx.update(groups).set({ tableId: target.id, updatedAt: new Date() }).where(eq(groups.id, group.id));
    await auditService.record(tx as unknown as Db, {
      who: actorWho,
      tournamentId,
      what: 'group.move',
      before: { groupId: group.id, tableId: group.tableId, releasedMatchIds: released.map((r) => r.id).sort() },
      after: { groupId: group.id, tableId: target.id },
    });

    const refill = await refillTableQueues(tx, { tournamentId, actorWho, announce: false, keepGroupIds: [group.id] });
    const affectedTableIds = [
      ...new Set([...oldTables, ...(group.tableId ? [group.tableId] : []), target.id, ...refill.affectedTableIds]),
    ].sort();
    await emitQueueChanged(tx, affectedTableIds);
    return { changed: true, groupId: group.id, tableId: target.id, affectedTableIds };
  });
}

export interface BoardGroup {
  id: string;
  name: string;
  divisionId: string;
  divisionName: string;
  /** Matches still to play (scheduled, called or in play). */
  matchesLeft: number;
  started: boolean;
  /** The table the group is assigned to (the `fromTableId` of a move). */
  tableId: string | null;
  /** Played on more than one table (RUL-012 item 6): shown on each of them. */
  shared: boolean;
}

/**
 * Each table's groups, in the order it plays them (TAB-007 item 2): the groups assigned to it (started first,
 * then in the order they got the table, then most matches left, then division and group name), then the groups
 * assigned elsewhere that it shares (a match of theirs is queued or in play here). Groups with nothing left to
 * play are not listed. Admin only.
 */
export async function readBoardGroups(db: Db, tournamentIdInput?: string): Promise<Map<string, BoardGroup[]>> {
  const tournamentId = tournamentIdInput ?? (await currentTournamentId(db));
  const rows = await db
    .select({
      id: groups.id, name: groups.name, tableId: groups.tableId, updatedAt: groups.updatedAt,
      divisionId: divisions.id, divisionName: divisions.name,
      pool: divisions.pool, minAge: divisions.minAge, sexRule: divisions.sexRule,
    })
    .from(groups)
    .innerJoin(divisions, eq(divisions.id, groups.divisionId))
    .where(eq(divisions.tournamentId, tournamentId));
  const byTable = new Map<string, BoardGroup[]>();
  if (rows.length === 0) return byTable;
  const groupMatches = await db
    .select({ groupId: matches.groupId, status: matches.status, tableId: matches.tableId })
    .from(matches)
    .where(inArray(matches.groupId, rows.map((r) => r.id)));

  const collator = new Intl.Collator('sk');
  const entries = rows.flatMap((r) => {
    const mine = groupMatches.filter((m) => m.groupId === r.id);
    const left = mine.filter((m) => (UNFINISHED as readonly string[]).includes(m.status));
    if (left.length === 0) return [];
    const tablesHere = new Set(left.filter((m) => m.tableId).map((m) => m.tableId as string));
    if (r.tableId) tablesHere.add(r.tableId);
    const started = mine.some((m) => (STARTED as readonly string[]).includes(m.status));
    return [{ row: r, left: left.length, started, tablesHere }];
  });
  const order = (a: (typeof entries)[number], b: (typeof entries)[number]) =>
    Number(b.started) - Number(a.started) || a.row.updatedAt.getTime() - b.row.updatedAt.getTime() || b.left - a.left ||
    compareDivisions({ ...a.row, name: a.row.divisionName }, { ...b.row, name: b.row.divisionName }) || collator.compare(a.row.name, b.row.name) || (a.row.id < b.row.id ? -1 : 1);

  const tableIds = new Set(entries.flatMap((e) => [...e.tablesHere]));
  for (const tableId of tableIds) {
    const own = entries.filter((e) => e.row.tableId === tableId).sort(order);
    const sharedHere = entries.filter((e) => e.row.tableId !== tableId && e.tablesHere.has(tableId)).sort(order);
    byTable.set(tableId, [...own, ...sharedHere].map((e) => ({
      id: e.row.id,
      name: e.row.name,
      divisionId: e.row.divisionId,
      divisionName: poolDivisionName(e.row.divisionName, e.row.pool),
      matchesLeft: e.left,
      started: e.started,
      tableId: e.row.tableId,
      shared: e.tablesHere.size > 1,
    })));
  }
  return byTable;
}
