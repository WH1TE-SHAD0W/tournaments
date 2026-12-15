import type { Db } from '../../lib/db.js';
import { tables, type Table, type NewTable } from './schema.js';
import { matches } from '../scoring/schema.js';
import { eq, count } from 'drizzle-orm';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { auditService } from '../audit/service.js';

export const tablesService = {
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
