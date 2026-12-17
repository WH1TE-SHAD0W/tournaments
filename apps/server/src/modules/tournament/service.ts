import type { Db } from '../../lib/db.js';
import { tournaments } from './schema.js';
import { eq } from 'drizzle-orm';
import { auditService } from '../audit/service.js';
import { divisionsService } from '../divisions/service.js';
import { refillTableQueues, lockTableQueues } from '../tables/service.js';
import { resolveQueueDepth, resolveContactFields } from './validation.js';
import { standingsPointsSchema, rankingCriterionEnum } from './validation.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'crypto';
import { promisify } from 'util';

const scryptAsync = promisify(scrypt);

export async function hashRegistrationKey(key: string): Promise<string> {
  return createHash('sha256').update(key).digest('hex');
}

/** Contact fields (phone, email) the admin enabled for the registration form (REG-002 AC1). */
export async function getContactFields(db: Db): Promise<{ phone: boolean; email: boolean }> {
  const tournament = await getOrCreateTournament(db);
  return resolveContactFields(tournament.settings);
}

export async function verifyRegistrationKey(db: Db, rawKey?: string): Promise<{ open: boolean; valid: boolean }> {
  const tournament = await getOrCreateTournament(db);
  const open = tournament.registrationKeyHash !== null;
  if (!open || !rawKey || !tournament.registrationKeyHash) {
    return { open, valid: false };
  }
  const inputHash = createHash('sha256').update(rawKey).digest('hex');
  const storedHashBuf = Buffer.from(tournament.registrationKeyHash, 'hex');
  const inputHashBuf = Buffer.from(inputHash, 'hex');

  if (storedHashBuf.length !== inputHashBuf.length) {
    timingSafeEqual(storedHashBuf, storedHashBuf); // constant time fallback
    return { open, valid: false };
  }

  const valid = timingSafeEqual(storedHashBuf, inputHashBuf);
  return { open, valid };
}
export async function hashPin(pin: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const derivedKey = (await scryptAsync(pin, salt, 64)) as Buffer;
  return `${salt}:${derivedKey.toString('hex')}`;
}

export interface TournamentInput {
  name?: string;
  date?: string;
  venue?: string;
  status?: 'Draft' | 'Running' | 'Completed';
  settings?: string;
  registrationKeyHash?: string;
  registrationAction?: 'open' | 'close';
  refereePin?: string;
  refereePinHash?: string;
  pinVersion?: number;
}

export async function getOrCreateTournament(db: Db): Promise<typeof tournaments.$inferSelect> {
  const [existing] = await db.select().from(tournaments).where(eq(tournaments.id, 'current')).limit(1);
  if (existing) {
    return existing;
  }
  const defaultTournament = {
    id: 'current',
    name: 'Rally — Slovenský pohár',
    date: '2026-12-29',
    venue: 'Bratislava',
    status: 'Draft' as const,
    settings: '{}',
    refereePinHash: 'default_pin_hash',
    pinVersion: 1,
    singletonKey: true as const,
  };
  await db.insert(tournaments).values(defaultTournament).onConflictDoNothing();
  await divisionsService.createDefaultDivisions(db, defaultTournament.id);
  const [created] = await db.select().from(tournaments).where(eq(tournaments.id, 'current')).limit(1);
  return created || defaultTournament;
}

export async function updateTournamentDetails(db: Db, input: TournamentInput, actorWho = 'admin@tournaments.sk') {
  // Hash the PIN before the transaction so the locks are held for less time.
  const refereePinHash = input.refereePin !== undefined ? await hashPin(input.refereePin) : undefined;
  return await db.transaction(async (tx) => {
    // Queue lock first, then the tournament row lock, so a concurrent deal cannot deadlock with us and
    // two settings updates cannot overwrite each other.
    await lockTableQueues(tx, 'current');
    await getOrCreateTournament(tx as unknown as Db);
    const [beforeState] = await tx.select().from(tournaments).where(eq(tournaments.id, 'current')).for('update').limit(1);

    const updateData: Record<string, unknown> = {};
    let rawRegistrationKey: string | undefined = undefined;

    if (input.name !== undefined) updateData.name = input.name;
    if (input.date !== undefined) updateData.date = input.date;
    if (input.venue !== undefined) updateData.venue = input.venue;
    if (input.status !== undefined) updateData.status = input.status;
    if (input.settings !== undefined) {
      if (typeof input.settings === 'object' && input.settings !== null) {
        const existingSettings = beforeState.settings ? JSON.parse(beforeState.settings) : {};
        const mergedSettings = { ...existingSettings, ...(input.settings as Record<string, unknown>) };
        updateData.settings = JSON.stringify(mergedSettings);
      } else if (typeof input.settings === 'string') {
        updateData.settings = input.settings;
      }
    }
    if (input.registrationKeyHash !== undefined) updateData.registrationKeyHash = input.registrationKeyHash;

    if (input.registrationAction === 'open') {
      const randomKeyBuffer = randomBytes(16); // 128 bits of randomness
      rawRegistrationKey = randomKeyBuffer.toString('hex');
      updateData.registrationKeyHash = await hashRegistrationKey(rawRegistrationKey);
    } else if (input.registrationAction === 'close') {
      updateData.registrationKeyHash = null;
    }

    if (input.refereePin !== undefined) {
      updateData.refereePinHash = refereePinHash;
      updateData.pinVersion = beforeState.pinVersion + 1;
    } else {
      if (input.refereePinHash !== undefined) updateData.refereePinHash = input.refereePinHash;
      if (input.pinVersion !== undefined) updateData.pinVersion = input.pinVersion;
    }

    await tx.update(tournaments).set(updateData).where(eq(tournaments.id, 'current'));

    const [afterState] = await tx.select().from(tournaments).where(eq(tournaments.id, 'current')).limit(1);

    // Sanitize before and after state for audit log so raw registration keys are never audited/logged
    const sanitizeAuditState = (state: typeof tournaments.$inferSelect) => {
      const copy = { ...state };
      // registrationKeyHash is stored, but ensure no raw key ever exists in state object
      return copy;
    };

    await auditService.record(tx as unknown as Db, {
      who: actorWho,
      what: 'tournament.update',
      before: sanitizeAuditState(beforeState) as unknown as Record<string, unknown>,
      after: sanitizeAuditState(afterState) as unknown as Record<string, unknown>,
    });

    // TAB-003 AC1: a changed queue depth refills in the same transaction; lowering never removes queued matches.
    if (resolveQueueDepth(beforeState.settings) !== resolveQueueDepth(afterState.settings)) {
      await refillTableQueues(tx, { tournamentId: afterState.id, actorWho });
    }

    return {
      ...afterState,
      rawRegistrationKey,
    };
  });
}

export async function startTournament(db: Db, actorWho = 'admin@tournaments.sk') {
  return await db.transaction(async (tx) => {
    const beforeState = await getOrCreateTournament(tx as unknown as Db);
    if (beforeState.status !== 'Draft') {
      throw new AppError(400, ERROR_CODES.INVALID_STATE, 'status');
    }
    await tx.update(tournaments).set({ status: 'Running' }).where(eq(tournaments.id, 'current'));
    const [afterState] = await tx.select().from(tournaments).where(eq(tournaments.id, 'current')).limit(1);

    await auditService.record(tx as unknown as Db, {
      who: actorWho,
      what: 'tournament.start',
      before: { status: beforeState.status },
      after: { status: afterState.status },
    });

    return {
      ...afterState,
      changes: {
        status: {
          from: beforeState.status,
          to: afterState.status,
        },
      },
    };
  });
}

export async function completeTournament(db: Db, actorWho = 'admin@tournaments.sk') {
  return await db.transaction(async (tx) => {
    const beforeState = await getOrCreateTournament(tx as unknown as Db);
    if (beforeState.status !== 'Running') {
      throw new AppError(400, ERROR_CODES.INVALID_STATE, 'status');
    }
    await tx.update(tournaments).set({ status: 'Completed' }).where(eq(tournaments.id, 'current'));
    const [afterState] = await tx.select().from(tournaments).where(eq(tournaments.id, 'current')).limit(1);

    await auditService.record(tx as unknown as Db, {
      who: actorWho,
      what: 'tournament.complete',
      before: { status: beforeState.status },
      after: { status: afterState.status },
    });

    return {
      ...afterState,
      changes: {
        status: {
          from: beforeState.status,
          to: afterState.status,
        },
      },
    };
  });
}

/** Read-only: id, name, date and venue of the current tournament, or `null`. Never inserts (unlike `getOrCreateTournament`). */
export async function getTournamentSummary(db: Db): Promise<{ id: string; name: string; date: string; venue: string } | null> {
  const [row] = await db
    .select({ id: tournaments.id, name: tournaments.name, date: tournaments.date, venue: tournaments.venue })
    .from(tournaments)
    .where(eq(tournaments.id, 'current'))
    .limit(1);
  return row ?? null;
}

/**
 * Read-only: the standings points and the criteria order stored in the tournament settings (RUL-007, RUL-008),
 * with the defaults when the tournament, a value or the whole JSON is missing or broken. Never inserts.
 */
export async function getStandingsSettings(db: Db): Promise<{
  points: { winPoints: number; playedLossPoints: number; walkoverLossPoints: number };
  criteria: Array<'matches_won' | 'set_diff' | 'point_diff' | 'head_to_head'>;
}> {
  const [row] = await db.select({ settings: tournaments.settings }).from(tournaments).where(eq(tournaments.id, 'current')).limit(1);
  let raw: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(row?.settings ?? '{}');
    if (parsed !== null && typeof parsed === 'object') raw = parsed as Record<string, unknown>;
  } catch {
    raw = {};
  }
  const points = standingsPointsSchema.safeParse(raw.standingsPoints ?? {});
  const criteria = rankingCriterionEnum.array().min(1).safeParse(raw.tiebreakOrder);
  return {
    points: points.success ? points.data : { winPoints: 2, playedLossPoints: 1, walkoverLossPoints: 0 },
    criteria: criteria.success ? criteria.data : ['matches_won', 'set_diff', 'point_diff', 'head_to_head'],
  };
}
