import type { Db } from '../../lib/db.js';
import { isBestOf, resolveRankingCriteria, withRowValues, type BestOf, type FormatRow, type RankingCriterion } from '@tournaments/rules';
import { refreshLicences } from '../detection/service.js';
import { tournaments } from './schema.js';
import { eq, sql } from 'drizzle-orm';
import { currentTournamentId, generateTournamentId, NO_TOURNAMENT_ID } from '../../lib/current-tournament.js';
import { auditService } from '../audit/service.js';
import { divisionsService } from '../divisions/service.js';
import { lockQueuesForDeciders, refillTableQueues, lockTableQueues } from '../tables/service.js';
import { resolveQueueDepth, resolveTapToConfirm, resolveContactFields, standingsPointsSchema, storedRankingCriterionEnum, checkSupport } from './validation.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'crypto';
import { promisify } from 'util';
import { decryptSecretCopy, encryptSecretCopy } from '../../lib/secret-copy.js';

const scryptAsync = promisify(scrypt);

/**
 * Test and seed helper only since #1226 (REG-001 has no key): e2e seeds use it to store a non-null open marker in
 * `registration_key_hash`. The app never calls it.
 */
export async function hashRegistrationKey(key: string): Promise<string> {
  return createHash('sha256').update(key).digest('hex');
}

/** Contact fields (phone, email) the admin enabled for the registration form (REG-002 AC1). */
export async function getContactFields(db: Db): Promise<{ phone: boolean; email: boolean }> {
  const tournament = await getOrCreateTournament(db);
  return resolveContactFields(tournament.settings);
}

/**
 * REG-001 items 2 and 3 (#1226): whether the current tournament's registration window is open (the old fixed
 * `/api/register` mount). There is no key any more: the window is the only gate.
 */
export async function isRegistrationOpen(db: Db): Promise<boolean> {
  const tournament = await getOrCreateTournament(db);
  return tournament.registrationKeyHash !== null;
}
/**
 * Checks a PIN against a stored `salt:key` scrypt hash in constant time (BUF-002 item 3, as SCO-001 checks the referee
 * PIN). A missing or malformed hash never matches.
 */
export async function verifyPinHash(storedHash: string | null, candidatePin: string): Promise<boolean> {
  const [salt, keyHex] = (storedHash ?? '').split(':');
  if (!salt || !keyHex) return false;
  try {
    const derived = (await scryptAsync(candidatePin, salt, 64)) as Buffer;
    const stored = Buffer.from(keyHex, 'hex');
    return derived.length === stored.length && timingSafeEqual(derived, stored);
  } catch {
    return false;
  }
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
  const state = [row.name, row.date, row.venue, row.status, row.settings, row.registrationKeyHash, row.pinVersion, row.buffetPinVersion];
  return createHash('sha256').update(JSON.stringify(state)).digest('hex').slice(0, 32);
}

/**
 * ADM-004: whether a referee PIN has been set. Read from the shape of the stored hash (`salt:key`, as `verifyPin`
 * reads it), so the screen learns yes or no and never the hash. The seeded placeholder has no such shape: no PIN yet.
 */
export function refereePinIsSet(row: Pick<typeof tournaments.$inferSelect, 'refereePinHash'>): boolean {
  return pinHashIsSet(row.refereePinHash);
}

/** BUF-001: whether a buffet PIN has been set (yes or no only, never the hash). */
export function buffetPinIsSet(row: Pick<typeof tournaments.$inferSelect, 'buffetPinHash'>): boolean {
  return pinHashIsSet(row.buffetPinHash);
}

function pinHashIsSet(hash: string | null): boolean {
  const [salt, key] = (hash ?? '').split(':');
  return Boolean(salt && key);
}

/** The organiser's support text in the stored settings ('' without one). */
function supportTextOf(settings: string): string {
  const support = (JSON.parse(settings) as { support?: { text?: unknown } }).support;
  return typeof support?.text === 'string' ? support.text : '';
}

/**
 * The settings as an audit entry keeps them: without the organiser's free support text (SPN-011 Default, as SPN-002
 * item 9), so the log never holds a sentence that could name a player.
 */
function auditSettings(settings: string): unknown {
  const parsed = JSON.parse(settings) as { support?: Record<string, unknown> };
  if (!parsed.support) return parsed;
  const { text: _text, ...support } = parsed.support;
  return { ...parsed, support };
}

/** An update that carried an expected version which is no longer the current one. Carries the current row. */
export class StaleTournamentError extends AppError {
  constructor(readonly current: typeof tournaments.$inferSelect) {
    super(409, ERROR_CODES.STALE_VERSION);
    this.name = 'StaleTournamentError';
  }
}

/**
 * Merges a settings change into the stored settings. Top level: a named key replaces its value. The nested
 * settings (standings points, match formats, support) merge one level deeper, so a change of one field keeps its siblings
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
    // DIV-010: the rows merge row by row (a change of the final keeps a stored semi-final), and a saved row removes
    // the old per-round keys read under it (DIV-010 Default, old values).
    const rows = (patch.playoffRows ?? {}) as Partial<Record<FormatRow, BestOf>>;
    const next = withRowValues(stored, { ...rows, ...(isBestOf(patch.group) ? { group: patch.group } : {}) });
    merged.matchFormats = { group: 3, ...next };
  }
  // SPN-011: the merged details are checked as a whole, so support is never on without a valid IBAN and a name.
  if (change.support !== undefined) {
    const result = checkSupport({ ...(existing.support as object | undefined), ...(change.support as object | null) });
    if ('field' in result) throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, `settings.support.${result.field}`);
    merged.support = result.support;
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
  /** Tests and seeds only: sets the window's open marker directly (null-able column, REG-001). Not in the route's schema. */
  registrationKeyHash?: string;
  registrationAction?: 'open' | 'close';
  refereePin?: string;
  /** BUF-001: the buffet PIN, hashed and copied like the referee PIN. */
  buffetPin?: string;
  refereePinHash?: string;
  pinVersion?: number;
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
      name: 'Choppa',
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

/**
 * Changes one tournament's details, settings, registration window or referee PIN (ADM-002, ADM-004).
 * `tournamentIdInput` is the route's tournament (`/api/admin/t/:tournamentId/tournament`, #1029); left out, the
 * old fixed mount's current tournament. A PIN change bumps only this tournament's PIN version, so only its
 * referees are signed out (SCO-001 item 6).
 */
export async function updateTournamentDetails(db: Db, input: TournamentInput, actorWho = 'admin@tournaments.sk', tournamentIdInput?: string) {
  // Hash the PIN before the transaction so the locks are held for less time.
  const refereePinHash = input.refereePin !== undefined ? await hashPin(input.refereePin) : undefined;
  const buffetPinHash = input.buffetPin !== undefined ? await hashPin(input.buffetPin) : undefined;
  return await db.transaction(async (tx) => {
    // Queue lock first, then the tournament row lock, so a concurrent deal cannot deadlock with us and
    // two settings updates cannot overwrite each other.
    const existingId = tournamentIdInput ?? (await currentTournamentId(tx));
    if (existingId !== NO_TOURNAMENT_ID) await lockTableQueues(tx, existingId);
    const tournamentId = tournamentIdInput ?? (await getOrCreateTournament(tx as unknown as Db)).id;
    const [beforeState] = await tx.select().from(tournaments).where(eq(tournaments.id, tournamentId)).for('update').limit(1);
    if (!beforeState) throw new AppError(404, ERROR_CODES.NOT_FOUND);

    // The row is locked above: nobody changes it between this check and the update below.
    if (input.expectedVersion !== undefined && input.expectedVersion !== tournamentVersion(beforeState)) {
      throw new StaleTournamentError(beforeState);
    }

    const updateData: Record<string, unknown> = {};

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
      // REG-001 (#1226): there is no key. The old key-hash column (kept, no migration) only marks the window open:
      // a random marker that is never shown, sent or compared. Opening an open window keeps its marker.
      updateData.registrationKeyHash = beforeState.registrationKeyHash ?? randomBytes(32).toString('hex');
    } else if (input.registrationAction === 'close') {
      updateData.registrationKeyHash = null;
    }

    if (input.refereePin !== undefined) {
      // ADM-004 items 4 and 10: hash, copy and version change together in this transaction; the old copy is not kept.
      updateData.refereePinHash = refereePinHash;
      updateData.refereePinEncrypted = encryptSecretCopy('referee-pin', tournamentId, input.refereePin);
      updateData.pinVersion = beforeState.pinVersion + 1;
    } else {
      if (input.refereePinHash !== undefined) {
        // A hash set directly has no matching copy: the old one would show a PIN that no longer signs in.
        updateData.refereePinHash = input.refereePinHash;
        updateData.refereePinEncrypted = null;
      }
      if (input.pinVersion !== undefined) updateData.pinVersion = input.pinVersion;
    }
    if (input.buffetPin !== undefined) {
      // BUF-001 items 2 and 3: hash, copy and the buffet version together; only this tournament's buffet sessions end.
      updateData.buffetPinHash = buffetPinHash;
      updateData.buffetPinEncrypted = encryptSecretCopy('buffet-pin', tournamentId, input.buffetPin);
      updateData.buffetPinVersion = beforeState.buffetPinVersion + 1;
    }

    await tx.update(tournaments).set(updateData).where(eq(tournaments.id, tournamentId));
    // DET-010 item 3: whether a licence is valid depends on the tournament's date.
    if (input.date !== undefined && input.date !== beforeState.date) await refreshLicences(tx as unknown as Db, { tournamentId });

    const [afterState] = await tx.select().from(tournaments).where(eq(tournaments.id, tournamentId)).limit(1);

    // The audit entry holds only what an admin can read on the screen: never a stored hash, never a key or a PIN.
    const auditState = (state: typeof tournaments.$inferSelect) => ({
      name: state.name,
      date: state.date,
      venue: state.venue,
      status: state.status,
      settings: auditSettings(state.settings),
      registrationOpen: state.registrationKeyHash !== null,
    });
    await auditService.record(tx as unknown as Db, {
      who: actorWho,
      what: 'tournament.update',
      tournamentId,
      before: auditState(beforeState),
      after: { ...auditState(afterState), ...(supportTextOf(beforeState.settings) !== supportTextOf(afterState.settings) ? { supportTextChanged: true } : {}) },
    });
    if (input.refereePin !== undefined) {
      // ADM-004 AC3: its own entry; only the version number of the referees' sign-in is written, never the PIN.
      await auditService.record(tx as unknown as Db, {
        who: actorWho,
        what: 'tournament.referee_pin_change',
        tournamentId,
        before: { version: beforeState.pinVersion },
        after: { version: afterState.pinVersion, refereesSignedOut: true },
      });
    }
    if (input.buffetPin !== undefined) {
      // BUF-001 item 4: its own entry, naming the tournament and the admin; the version only, never the PIN.
      await auditService.record(tx as unknown as Db, {
        who: actorWho,
        what: 'tournament.buffet_pin_change',
        tournamentId,
        before: { version: beforeState.buffetPinVersion },
        after: { version: afterState.buffetPinVersion, buffetSignedOut: true },
      });
    }

    // TAB-003 AC1: a changed queue depth refills in the same transaction; lowering never removes queued matches.
    // TAB-003 item 4: switching tap-to-confirm off applies what was waiting for the admin, in the same transaction.
    const tapToConfirmOff = resolveTapToConfirm(beforeState.settings) && !resolveTapToConfirm(afterState.settings);
    // BRK-003 (#1557): the standings settings decide who is level, so they can close the tie of deciders still to play.
    const tiesMayChange = beforeState.settings !== afterState.settings && (await lockQueuesForDeciders(tx, afterState.id));
    if (tapToConfirmOff || tiesMayChange || resolveQueueDepth(beforeState.settings) !== resolveQueueDepth(afterState.settings)) {
      await refillTableQueues(tx, { tournamentId: afterState.id, actorWho });
    }

    return afterState;
  });
}

/** Which shared PIN a "Show PIN" asks for: the referee PIN (ADM-004) or the buffet PIN (BUF-001 item 2). */
export type SharedPinKind = 'referee' | 'buffet';

/**
 * ADM-004 items 5, 7 and 9 (and BUF-001 item 2 for the buffet PIN): the current PIN of one tournament, read from its
 * encrypted copy for the console's "Show PIN" action. No PIN set: `404 PIN_NOT_SET`. A PIN without a readable copy
 * (set before the copy existed, or the key in `.env` changed): `409 PIN_COPY_UNAVAILABLE`; sign-in with that PIN keeps
 * working. Each PIN shown writes an audit entry, in the same transaction as the read, that names who, which
 * tournament and when, never the PIN.
 */
export async function revealSharedPin(db: Db, kind: SharedPinKind, actorWho: string, tournamentIdInput?: string): Promise<string> {
  return await db.transaction(async (tx) => {
    const tournamentId = tournamentIdInput ?? (await getOrCreateTournament(tx as unknown as Db)).id;
    const [row] = await tx.select().from(tournaments).where(eq(tournaments.id, tournamentId)).limit(1);
    if (!row) throw new AppError(404, ERROR_CODES.NOT_FOUND);
    const referee = kind === 'referee';
    if (!(referee ? refereePinIsSet(row) : buffetPinIsSet(row))) throw new AppError(404, ERROR_CODES.PIN_NOT_SET);
    const pin = referee
      ? decryptSecretCopy('referee-pin', tournamentId, row.refereePinEncrypted)
      : decryptSecretCopy('buffet-pin', tournamentId, row.buffetPinEncrypted);
    if (pin === null) throw new AppError(409, ERROR_CODES.PIN_COPY_UNAVAILABLE);
    await auditService.record(tx as unknown as Db, {
      who: actorWho,
      what: referee ? 'tournament.referee_pin_show' : 'tournament.buffet_pin_show',
      tournamentId,
      before: null,
      after: { version: referee ? row.pinVersion : row.buffetPinVersion },
    });
    return pin;
  });
}

/** ADM-004 item 5: the referee PIN's "Show PIN" (see `revealSharedPin`). */
export function revealRefereePin(db: Db, actorWho: string, tournamentIdInput?: string): Promise<string> {
  return revealSharedPin(db, 'referee', actorWho, tournamentIdInput);
}

export async function startTournament(db: Db, actorWho = 'admin@tournaments.sk', tournamentIdInput?: string) {
  return await db.transaction(async (tx) => {
    const tournamentId = tournamentIdInput ?? (await getOrCreateTournament(tx as unknown as Db)).id;
    // The row is locked before the status is read: two admins starting at once cannot both move it (ADM-002 AC2).
    const [beforeState] = await tx.select().from(tournaments).where(eq(tournaments.id, tournamentId)).for('update').limit(1);
    if (beforeState.status !== 'Draft') {
      throw new AppError(400, ERROR_CODES.INVALID_STATE, 'status');
    }
    await tx.update(tournaments).set({ status: 'Running' }).where(eq(tournaments.id, tournamentId));
    const [afterState] = await tx.select().from(tournaments).where(eq(tournaments.id, tournamentId)).limit(1);

    await auditService.record(tx as unknown as Db, {
      who: actorWho,
      what: 'tournament.start',
      tournamentId,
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

export async function completeTournament(db: Db, actorWho = 'admin@tournaments.sk', tournamentIdInput?: string) {
  return await db.transaction(async (tx) => {
    const tournamentId = tournamentIdInput ?? (await getOrCreateTournament(tx as unknown as Db)).id;
    // The row is locked before the status is read: two admins completing at once cannot both move it (ADM-002 AC2).
    const [beforeState] = await tx.select().from(tournaments).where(eq(tournaments.id, tournamentId)).for('update').limit(1);
    if (beforeState.status !== 'Running') {
      throw new AppError(400, ERROR_CODES.INVALID_STATE, 'status');
    }
    await tx.update(tournaments).set({ status: 'Completed' }).where(eq(tournaments.id, tournamentId));
    const [afterState] = await tx.select().from(tournaments).where(eq(tournaments.id, tournamentId)).limit(1);

    await auditService.record(tx as unknown as Db, {
      who: actorWho,
      what: 'tournament.complete',
      tournamentId,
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
export async function getTournamentSummary(
  db: Db,
  tournamentId?: string,
): Promise<{ id: string; name: string; date: string; venue: string; settings: string | null; registrationOpen: boolean; detectionOn: boolean } | null> {
  const [row] = await db
    .select({
      id: tournaments.id,
      name: tournaments.name,
      date: tournaments.date,
      venue: tournaments.venue,
      settings: tournaments.settings,
      // REG-001 item 6: yes or no only; the column's value itself never leaves this query.
      registrationOpen: sql<boolean>`${tournaments.registrationKeyHash} is not null`,
      detectionOn: tournaments.detectionOn,
    })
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
  criteria: RankingCriterion[];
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
  const criteria = storedRankingCriterionEnum.array().min(1).safeParse(raw.tiebreakOrder);
  return {
    points: points.success ? points.data : { winPoints: 2, playedLossPoints: 1, walkoverLossPoints: 0 },
    // RUL-008 item 2 Default: the earlier default reads as today's, "matches won" as win percentage, a shorter order is
    // completed in the default order; nothing valid is the default.
    criteria: resolveRankingCriteria(criteria.success ? criteria.data : null),
  };
}
