import { eq } from 'drizzle-orm';
import type { Db } from '../../lib/db.js';
import { divisions, type Division } from './schema.js';
import { auditService } from '../audit/service.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import type { CreateDivisionInput, UpdateDivisionInput } from './validation.js';

export interface DivisionsService {
  listDivisions(db: Db, tournamentId?: string): Promise<Division[]>;
  createDivision(db: Db, input: CreateDivisionInput, actorWho?: string): Promise<Division>;
  updateDivision(db: Db, id: string, input: UpdateDivisionInput, actorWho?: string): Promise<Division>;
  deleteDivision(db: Db, id: string, actorWho?: string): Promise<void>;
}

export function createDivisionsService(): DivisionsService {
  return {
    async listDivisions(db, tournamentId = 'current') {
      return await db.select().from(divisions).where(eq(divisions.tournamentId, tournamentId));
    },

    async createDivision(db, input, actorWho = 'admin@tournaments.sk') {
      return await db.transaction(async (tx) => {
        const divisionId = input.id;
        const tournamentId = input.tournamentId || 'current';

        const [existing] = await tx.select().from(divisions).where(eq(divisions.id, divisionId)).limit(1);
        if (existing) {
          throw new AppError(409, ERROR_CODES.CONFLICT);
        }

        const newDivision = {
          id: divisionId,
          tournamentId,
          name: input.name,
          minAge: input.minAge ?? 0,
          maxAge: input.maxAge ?? 120,
          sexRule: input.sexRule ?? 'any',
          groupSize: input.groupSize ?? 4,
          groupCount: input.groupCount ?? null,
          qualifiersCount: input.qualifiersCount ?? 2,
          bracketMode: input.bracketMode ?? 'single_elimination',
          tieDecider: input.tieDecider ?? 'head_to_head',
          bestOfOverrides: input.bestOfOverrides ?? '{}',
          stage: input.stage ?? 'pool',
        };

        await tx.insert(divisions).values(newDivision);

        const [created] = await tx.select().from(divisions).where(eq(divisions.id, divisionId)).limit(1);

        await auditService.record(tx as unknown as Db, {
          who: actorWho,
          what: 'division.create',
          after: created as unknown as Record<string, unknown>,
        });

        return created;
      });
    },

    async updateDivision(db, id, input, actorWho = 'admin@tournaments.sk') {
      return await db.transaction(async (tx) => {
        const [current] = await tx.select().from(divisions).where(eq(divisions.id, id)).limit(1);
        if (!current) {
          throw new AppError(404, ERROR_CODES.NOT_FOUND);
        }

        // Check if division groups/stage are locked (DIV-003 AC1/AC2: while groups are not locked)
        if (current.stage !== 'pool') {
          throw new AppError(409, ERROR_CODES.MATCH_LOCKED);
        }

        const updateData: Record<string, unknown> = {};
        if (input.name !== undefined) updateData.name = input.name;
        if (input.minAge !== undefined) updateData.minAge = input.minAge;
        if (input.maxAge !== undefined) updateData.maxAge = input.maxAge;
        if (input.sexRule !== undefined) updateData.sexRule = input.sexRule;
        if (input.groupSize !== undefined) updateData.groupSize = input.groupSize;
        if (input.groupCount !== undefined) updateData.groupCount = input.groupCount;
        if (input.qualifiersCount !== undefined) updateData.qualifiersCount = input.qualifiersCount;
        if (input.bracketMode !== undefined) updateData.bracketMode = input.bracketMode;
        if (input.tieDecider !== undefined) updateData.tieDecider = input.tieDecider;
        if (input.bestOfOverrides !== undefined) updateData.bestOfOverrides = input.bestOfOverrides;
        if (input.stage !== undefined) updateData.stage = input.stage;

        await tx.update(divisions).set(updateData).where(eq(divisions.id, id));

        const [afterState] = await tx.select().from(divisions).where(eq(divisions.id, id)).limit(1);

        await auditService.record(tx as unknown as Db, {
          who: actorWho,
          what: 'division.update',
          before: current as unknown as Record<string, unknown>,
          after: afterState as unknown as Record<string, unknown>,
        });

        return afterState;
      });
    },

    async deleteDivision(db, id, actorWho = 'admin@tournaments.sk') {
      await db.transaction(async (tx) => {
        const [current] = await tx.select().from(divisions).where(eq(divisions.id, id)).limit(1);
        if (!current) {
          throw new AppError(404, ERROR_CODES.NOT_FOUND);
        }

        // DIV-003: Cannot delete division if groups are locked or stage is not pool
        if (current.stage !== 'pool') {
          throw new AppError(409, ERROR_CODES.MATCH_LOCKED);
        }

        await tx.delete(divisions).where(eq(divisions.id, id));

        await auditService.record(tx as unknown as Db, {
          who: actorWho,
          what: 'division.delete',
          before: current as unknown as Record<string, unknown>,
        });
      });
    },
  };
}

export const divisionsService = createDivisionsService();
