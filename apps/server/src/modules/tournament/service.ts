import type { Db } from '../../lib/db.js';
import { tournaments } from './schema.js';
import { eq, sql } from 'drizzle-orm';
import { currentTournamentId, generateTournamentId, NO_TOURNAMENT_ID } from '../../lib/current-tournament.js';
import { auditService } from '../audit/service.js';
import { divisionsService } from '../divisions/service.js';
import { refillTableQueues, lockTableQueues } from '../tables/service.js';
import { resolveQueueDepth, resolveTapToConfirm, resolveContactFields, standingsPointsSchema, rankingCriterionEnum } from './validation.js';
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

/**
 * A version of the tournament's editable state, derived from it (there is no version column): it changes whenever the
 * name, date, venue, status, settings, registration window or referee PIN change. A screen sends the one it was showing,
 * and an update that finds another one is refused (PLT-001: a stale version gets 409), so a second admin's change is never
 * overwritten without notice. It holds no secret: the PIN is represented by its version number only.
 */
export function tournamentVersion(row: typeof tournaments.$inferSelect): string {
  const state = [row.name, row.date, row.venue, row.status, row.settings, row.registrationKeyHash, row.pinVersion];
  return createHash('sha256').update(JSON.stringify(state)).digest('hex').slice(0, 32);
}

/**
 * ADM-004: whether a referee PIN has been set. Read from the shape of the stored hash (`salt:key`, as `verifyPin`
 * reads it), so the screen learns yes or no and never the hash. The seeded placeholder has no such shape: no PIN yet.
 */
export function refereePinIsSet(row: Pick<typeof tournaments.$inferSelect, 'refereePinHash'>): boolean {
  const [salt, key] = row.refereePinHash.split(':');
  return Boolean(salt && key);
}

/** An update that carried an expected version which is no longer the current one. Carries the current row. */
export class StaleTournamentError extends AppError {
  constructor(readonly current: typeof tournaments.$inferSelect) {
    super(409, ERROR_CODES.STALE_VERSION);
    this.name = 'StaleTournamentError';
  }
}

/**
 * Merges a settings change into the stored settings. Top level: a named key replaces its value. The two nested
 * settings (standings points, match formats) merge one level deeper, so a change of one field keeps its siblings
 * (`{standingsPoints:{winPoints:3}}` keeps the loss points), and a missing nested value starts from its default.
 */
export function mergeSettingsPatch(existing: Record<string, unknown>, change: Record<string, unknown>): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...existing, ...change };
  if (change.standingsPoints !== undefined && typeof change.standingsPoints === 'object' && change.standingsPoints !== null) {
    const base = { winPoints: 2, playedLossPoints: 1, walkoverLossPoints: 0, ...(existing.standingsPoints as object | undefined) };
    merged.standingsPoints = { ...base, ...(change.standingsPoints as object) };
  }
  if (change.matchFormats !== undefined && typeof change.matchFormats === 'object' && change.matchFormats !== null) {
    const stored = (existing.matchFormats ?? {}) as Record<string, unknown>;
    const patch = change.matchFormats as Record<string, unknown>;
    // The playoff rounds merge round by round: a change of the final keeps a stored semi-final.
    const storedRounds = (stored.playoffRounds ?? {}) as Record<string, unknown>;
    const patchRounds = (patch.playoffRounds ?? {}) as Record<string, unknown>;
    merged.matchFormats = { group: 3, ...stored, ...patch, playoffRounds: { ...storedRounds, ...patchRounds } };
  }
  return merged;
}

export interface TournamentInput {
  name?: string;
  date?: string;
  venue?: string;
  status?: 'Draft' | 'Running' | 'Completed';
  /** A change of some settings keys, as an object or JSON text of one; keys not named keep their stored value. */
  settings?: string | Record<string, unknown>;
  expectedVersion?: string;
  registrationKeyHash?: string;
  registrationAction?: 'open' | 'close';
  refereePin?: string;
  refereePinHash?: string;
  pinVersion?: number;
}

/**
 * The tournament a console route acts on: `tournamentId` when the route names one (`/api/admin/t/:tournamentId/…`,
 * ADM-011 item 3; the access check has already loaded it), otherwise the current one, created on first use.
 */
export async function getConsoleTournament(db: Db, tournamentId?: string): Promise<typeof tournaments.$inferSelect> {
  if (tournamentId === undefined) return getOrCreateTournament(db);
  const [row] = await db.select().from(tournaments).where(eq(tournaments.id, tournamentId)).limit(1);
  if (!row) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  return row;
}

export async function getOrCreateTournament(db: Db): Promise<typeof tournaments.$inferSelect> {
  const existingId = await currentTournamentId(db);
  if (existingId !== NO_TOURNAMENT_ID) {
    const [existing] = await db.select().from(tournaments).where(eq(tournaments.id, existingId)).limit(1);
    if (existing) return existing;
  }
  // No singleton key any more (ADM-002 item 3): a transaction-scoped advisory lock keeps two first
  // requests from each creating a default tournament.
  return await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('tournaments:create-default'))`);
    const againId = await currentTournamentId(tx);
    if (againId !== NO_TOURNAMENT_ID) {
      const [again] = await tx.select().from(tournaments).where(eq(tournaments.id, againId)).limit(1);
      if (again) return again;
    }
    const defaultTournament = {
      id: generateTournamentId(),
      name: 'Rally — Slovenský pohár',
      date: '2026-12-29',
      venue: 'Bratislava',
      status: 'Draft' as const,
      settings: '{}',
      refereePinHash: 'default_pin_hash',
      pinVersion: 1,
    };
    await tx.insert(tournaments).values(defaultTournament);
    await divisionsService.createDefaultDivisions(tx as unknown as Db, defaultTournament.id);
    const [created] = await tx.select().from(tournaments).where(eq(tournaments.id, defaultTournament.id)).limit(1);
    return created;
  });
}

export async function updateTournamentDetails(db: Db, input: TournamentInput, actorWho = 'admin@tournaments.sk', scopeId?: string) {
  // Hash the PIN before the transaction so the locks are held for less time.
  const refereePinHash = input.refereePin !== undefined ? await hashPin(input.refereePin) : undefined;
  return await db.transaction(async (tx) => {
    // Queue lock first, then the tournament row lock, so a concurrent deal cannot deadlock with us and
    // two settings updates cannot overwrite each other.
    const existingId = scopeId ?? (await currentTournamentId(tx));
    if (existingId !== NO_TOURNAMENT_ID) await lockTableQueues(tx, existingId);
    const tournamentId = (await getConsoleTournament(tx as unknown as Db, scopeId)).id;
    const [beforeState] = await tx.select().from(tournaments).where(eq(tournaments.id, tournamentId)).for('update').limit(1);

    // The row is locked above: nobody changes it between this check and the update below.
    if (input.expectedVersion !== undefined && input.expectedVersion !== tournamentVersion(beforeState)) {
      throw new StaleTournamentError(beforeState);
    }

    const updateData: Record<string, unknown> = {};
    let rawRegistrationKey: string | undefined = undefined;

    if (input.name !== undefined) updateData.name = input.name;
    if (input.date !== undefined) updateData.date = input.date;
    if (input.venue !== undefined) updateData.venue = input.venue;
    if (input.status !== undefined) updateData.status = input.status;
    if (input.settings !== undefined) {
      // Text and object are the same thing here: the named keys replace their stored values, the others stay.
      const change = typeof input.settings === 'string' ? (JSON.parse(input.settings) as Record<string, unknown>) : input.settings;
      const existingSettings = beforeState.settings ? (JSON.parse(beforeState.settings) as Record<string, unknown>) : {};
      updateData.settings = JSON.stringify(mergeSettingsPatch(existingSettings, change));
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

    await tx.update(tournaments).set(updateData).where(eq(tournaments.id, tournamentId));

    const [afterState] = await tx.select().from(tournaments).where(eq(tournaments.id, tournamentId)).limit(1);

    // The audit entry holds only what an admin can read on the screen: never a stored hash, never a key or a PIN.
    const auditState = (state: typeof tournaments.$inferSelect) => ({
      name: state.name,
      date: state.date,
      venue: state.venue,
      status: state.status,
      settings: JSON.parse(state.settings) as unknown,
      registrationOpen: state.registrationKeyHash !== null,
    });
    await auditService.record(tx as unknown as Db, {
      tournamentId,
      who: actorWho,
      what: 'tournament.update',
      before: auditState(beforeState),
      after: auditState(afterState),
    });
    if (input.refereePin !== undefined) {
      // ADM-004 AC3: its own entry; only the version number of the referees' sign-in is written, never the PIN.
      await auditService.record(tx as unknown as Db, {
        tournamentId,
        who: actorWho,
        what: 'tournament.referee_pin_change',
        before: { version: beforeState.pinVersion },
        after: { version: afterState.pinVersion, refereesSignedOut: true },
      });
    }

    // TAB-003 AC1: a changed queue depth refills in the same transaction; lowering never removes queued matches.
    // TAB-003 item 4: switching tap-to-confirm off applies what was waiting for the admin, in the same transaction.
    const tapToConfirmOff = resolveTapToConfirm(beforeState.settings) && !resolveTapToConfirm(afterState.settings);
    if (tapToConfirmOff || resolveQueueDepth(beforeState.settings) !== resolveQueueDepth(afterState.settings)) {
      await refillTableQueues(tx, { tournamentId: afterState.id, actorWho });
    }

    return {
      ...afterState,
      rawRegistrationKey,
    };
  });
}

export async function startTournament(db: Db, actorWho = 'admin@tournaments.sk', scopeId?: string) {
  return await db.transaction(async (tx) => {
    const tournamentId = (await getConsoleTournament(tx as unknown as Db, scopeId)).id;
    // The row is locked before the status is read: two admins starting at once cannot both move it (ADM-002 AC2).
    const [beforeState] = await tx.select().from(tournaments).where(eq(tournaments.id, tournamentId)).for('update').limit(1);
    if (beforeState.status !== 'Draft') {
      throw new AppError(400, ERROR_CODES.INVALID_STATE, 'status');
    }
    await tx.update(tournaments).set({ status: 'Running' }).where(eq(tournaments.id, tournamentId));
    const [afterState] = await tx.select().from(tournaments).where(eq(tournaments.id, tournamentId)).limit(1);

    await auditService.record(tx as unknown as Db, {
      tournamentId,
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

export async function completeTournament(db: Db, actorWho = 'admin@tournaments.sk', scopeId?: string) {
  return await db.transaction(async (tx) => {
    const tournamentId = (await getConsoleTournament(tx as unknown as Db, scopeId)).id;
    // The row is locked before the status is read: two admins completing at once cannot both move it (ADM-002 AC2).
    const [beforeState] = await tx.select().from(tournaments).where(eq(tournaments.id, tournamentId)).for('update').limit(1);
    if (beforeState.status !== 'Running') {
      throw new AppError(400, ERROR_CODES.INVALID_STATE, 'status');
    }
    await tx.update(tournaments).set({ status: 'Completed' }).where(eq(tournaments.id, tournamentId));
    const [afterState] = await tx.select().from(tournaments).where(eq(tournaments.id, tournamentId)).limit(1);

    await auditService.record(tx as unknown as Db, {
      tournamentId,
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

/**
 * Read-only: id, name, date and venue of tournament `tournamentId` (left out: the current one), or `null`. Never
 * inserts (unlike `getOrCreateTournament`).
 */
export async function getTournamentSummary(db: Db, tournamentId?: string): Promise<{ id: string; name: string; date: string; venue: string } | null> {
  const [row] = await db
    .select({ id: tournaments.id, name: tournaments.name, date: tournaments.date, venue: tournaments.venue })
    .from(tournaments)
    .where(eq(tournaments.id, tournamentId ?? (await currentTournamentId(db))))
    .limit(1);
  return row ?? null;
}

/**
 * Read-only: the standings points and the criteria order stored in the tournament settings (RUL-007, RUL-008),
 * with the defaults when the tournament, a value or the whole JSON is missing or broken. Never inserts.
 */
export async function getStandingsSettings(db: Db, tournamentId?: string): Promise<{
  points: { winPoints: number; playedLossPoints: number; walkoverLossPoints: number };
  criteria: Array<'matches_won' | 'set_diff' | 'point_diff' | 'head_to_head'>;
}> {
  const [row] = await db.select({ settings: tournaments.settings }).from(tournaments).where(eq(tournaments.id, tournamentId ?? (await currentTournamentId(db)))).limit(1);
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
