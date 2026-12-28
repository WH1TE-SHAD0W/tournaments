import { type Db } from '../../lib/db.js';
import { queueNewPlayers, refreshLicences, requeueRenamedPlayer } from '../detection/service.js';
import { DELETED_TOKEN_HASH, memberStateColumns, memberStateOf, playerPoolOf, players, type MemberState } from './schema.js';
import { eq, sql, inArray, and, isNotNull, isNull, ne } from 'drizzle-orm';
import type { SQL, AnyColumn } from 'drizzle-orm';
import { createHash, randomBytes } from 'node:crypto';
import { decryptSecretCopy, encryptSecretCopy } from '../../lib/secret-copy.js';
import { auditService } from '../audit/service.js';
import { createIdempotencyService, routeKey, type IdempotencyService } from '../idempotency/service.js';
import { divisionsService, leaveCategory, lockDivisions } from '../divisions/service.js';
import { divisions } from '../divisions/schema.js';
import { groups, groupMemberships } from '../divisions/group-schema.js';
import { lockQueuesForDeciders, lockTableQueues, refillTableQueues } from '../tables/service.js';
import { isLockTimeout, MatchBusyError, START_LOCK_TIMEOUT_MS, recordWithdrawalWalkovers, type WithdrawalWalkoverCounts } from '../scoring/service.js';
import type { DbTransaction } from '../../lib/events.js';
import { type AddPlayerInput, type EditPlayerInput, phoneValueSchema, emailValueSchema } from './validation.js';
import { assertNicknameFree, publicNameSql, readNameChoice, searchRealNameOrNickname, takenNameKeys } from './public-name.js';
import { nicknameKey, nicknameProblem, normaliseNickname, oddNicknameReason, poolOfState, type PlayerPool } from '@tournaments/rules';
import { getOrCreateTournament } from '../tournament/service.js';
import { tournaments, type Tournament } from '../tournament/schema.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { currentTournamentId } from '../../lib/current-tournament.js';

/**
 * The tournament a service call acts on (ADM-011 items 3 and 4, #1027): the route's tournament when the
 * router is mounted under `/t/:tournamentId/…`, else the current one (the old fixed routes). Every query
 * about players is scoped by this id, so a player id of another tournament is never found.
 */
export async function scopeTournamentId(db: Db, tournamentId?: string): Promise<string> {
  return tournamentId ?? (await currentTournamentId(db));
}

/**
 * The tournament row a write needs (cap, waitlist, approval mode, contact fields): the given one, or on the
 * old fixed routes the current one, created when there is none yet (as before). An unknown id is `404`.
 */
export async function scopeTournament(db: Db, tournamentId?: string): Promise<Tournament> {
  if (tournamentId === undefined) return getOrCreateTournament(db);
  const [row] = await db.select().from(tournaments).where(eq(tournaments.id, tournamentId)).limit(1);
  if (!row) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  return row;
}

/** The player `playerId` if it belongs to tournament `tournamentId` (ADM-011 item 4: another tournament's player is not found). */
function playerOf(playerId: string, tournamentId: string) {
  return and(eq(players.id, playerId), eq(players.tournamentId, tournamentId));
}

export function sanitizePlayerRecord(p: typeof players.$inferSelect | null) {
  if (!p) return null;
  return {
    id: p.id,
    name: p.name,
    showName: p.showName,
    nickname: p.nickname,
    age: p.age,
    sex: p.sex,
    phone: p.phone,
    email: p.email,
    status: p.status,
    source: p.source,
    divisionId: p.divisionId,
    divisionManual: p.divisionManual,
    isDuplicate: p.isDuplicate,
    clubPlayer: p.clubPlayer,
    memberState: memberStateOf(p),
    arrivedAt: p.arrivedAt,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

/** The answer of a withdrawal: the player (no secrets) and what happened to his unplayed matches (DIV-009 AC2). */
export interface WithdrawPlayerResult extends WithdrawalWalkoverCounts {
  player: NonNullable<ReturnType<typeof sanitizePlayerRecord>>;
}


/**
 * DIV-009 (REG-007 AC3): withdraws a player. Before the groups lock he is taken out of his group and his division
 * (item 1). After the lock he keeps his division and his group, his unplayed matches become walkovers to the
 * opponents, and his played matches stand (item 2, `recordWithdrawalWalkovers`). One transaction: the status, the
 * walkovers, the tables, the queues, the audit entries and the events.
 *
 * LOCK ORDER, the one order of the repository (as merge.ts; the same order as the walkover, start and finish paths):
 *   1. the registration lock;
 *   2. the division locks of EVERY division of the tournament (sorted; read again until the list is stable);
 *   3. the queue lock of the tournament (`lockTableQueues`);
 *   4. the player row (FOR UPDATE), then his matches (FOR UPDATE, by id, inside `recordWithdrawalWalkovers`).
 * Nothing about the player, his group or his matches is read before the locks. The player row is read again after
 * the locks and the decision is made on that row: a withdrawal at the same moment as a move into a locked group, a
 * merge, a start or a finish waits for the same lock, then finds the row it was waiting for. A second withdrawal
 * waits for the registration lock and then finds the player withdrawn.
 *
 * Waiting is bounded by `START_LOCK_TIMEOUT_MS`: a lock that is not free in time throws `MatchBusyError` (503
 * SERVER_BUSY) and nothing is changed. A player already withdrawn gets his record back and no change at all (no audit,
 * no walkover). Returns null when the player does not exist.
 */
export async function withdrawPlayer(db: Db, playerId: string, actorWho = 'admin@tournaments.sk', tournamentId?: string): Promise<WithdrawPlayerResult | null> {
  try {
    return await db.transaction(async (tx) => {
      // The first statement, so the lock waits of this transaction are bounded (transaction-local).
      await tx.execute(sql`SELECT set_config('lock_timeout', ${`${START_LOCK_TIMEOUT_MS}ms`}, true)`);
      return await withdrawInTx(tx as unknown as Db, playerId, actorWho, await scopeTournamentId(tx as unknown as Db, tournamentId));
    });
  } catch (err) {
    if (isLockTimeout(err)) throw new MatchBusyError();
    throw err;
  }
}

async function tournamentDivisionIds(db: Db, tournamentId: string): Promise<string[]> {
  const rows = await db.select({ id: divisions.id }).from(divisions).where(eq(divisions.tournamentId, tournamentId));
  return rows.map((d) => d.id).sort();
}

/** Takes every division lock of the tournament in sorted order, again until the list read under the locks is the locked one. */
async function lockAllDivisions(db: Db, tournamentId: string): Promise<void> {
  let divisionIds = await tournamentDivisionIds(db, tournamentId);
  for (;;) {
    await lockDivisions(db, divisionIds);
    const again = await tournamentDivisionIds(db, tournamentId);
    if (again.length === divisionIds.length && again.every((id, i) => id === divisionIds[i])) return;
    divisionIds = again;
  }
}

/** Imported when needed: the playoffs module imports modules that import this one. */
async function noteTieDepartures(db: Db, divisionId: string, playerId: string, change: 'leaves' | 'returns'): Promise<void> {
  const { playoffsService } = await import('../playoffs/service.js');
  await playoffsService.noteTieDepartures(db, divisionId, playerId, change);
}

async function withdrawInTx(db: Db, playerId: string, actorWho: string, tournamentId: string): Promise<WithdrawPlayerResult | null> {
  const tx = db as unknown as DbTransaction;
  await lockRegistrations(db);
  await lockAllDivisions(db, tournamentId);
  await lockTableQueues(tx, tournamentId);

  const [existing] = await db.select().from(players).where(playerOf(playerId, tournamentId)).for('update').limit(1);
  if (!existing) return null;
  if (existing.status === 'withdrawn') {
    return { player: sanitizePlayerRecord(existing)!, walkovers: 0, matchesInPlay: 0, matchesWithoutOpponent: 0, matchesInClosedDivision: 0 };
  }

  // Locked (DIV-009 AC2): the division is past the draw, or his group is locked. Then he keeps both.
  const [own] = existing.divisionId
    ? await db.select({ stage: divisions.stage }).from(divisions).where(eq(divisions.id, existing.divisionId)).limit(1)
    : [];
  const [lockedGroup] = await db
    .select({ id: groups.id })
    .from(groupMemberships)
    .innerJoin(groups, eq(groupMemberships.groupId, groups.id))
    .where(and(eq(groupMemberships.playerId, playerId), eq(groups.locked, true)))
    .limit(1);
  const locked = (own !== undefined && own.stage !== 'pool' && own.stage !== 'started') || lockedGroup !== undefined;

  // Before the lock (DIV-009 AC1): out of his group and out of his division, as before.
  if (!locked) await divisionsService.removePlayerFromUnlockedGroup(db, playerId);

  if (locked && existing.divisionId) await noteTieDepartures(db, existing.divisionId, playerId, 'leaves');
  await db
    .update(players)
    .set({
      status: 'withdrawn',
      ...(locked ? {} : { divisionId: null, divisionManual: false }),
      updatedAt: new Date(),
    })
    .where(eq(players.id, playerId));

  const counts = await recordWithdrawalWalkovers(tx, playerId, actorWho);
  // His tie may be closed now, also when none of his matches was on a table (BRK-003, #1557).
  if (existing.divisionId && (await lockQueuesForDeciders(tx, tournamentId, existing.divisionId))) await refillTableQueues(tx, { tournamentId, actorWho });

  const [updated] = await db.select().from(players).where(eq(players.id, playerId)).limit(1);
  await auditService.record(db, {
    who: actorWho,
    what: 'player.withdraw',
    before: sanitizePlayerRecord(existing) as Record<string, unknown>,
    after: sanitizePlayerRecord(updated) as Record<string, unknown>,
    playerId: updated.id,
  });

  return { player: sanitizePlayerRecord(updated)!, ...counts };
}

export function hashPersonalToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * A new personal link (REG-003 item 2): 128 bits of randomness, and what is stored of it. The hash is how the link is
 * looked up; the encrypted copy, bound to that hash, is only for the admin's "Odkaz a QR" (REG-007 item 13). Both columns
 * are always written together, in one statement.
 */
function newPersonalToken(): { personalToken: string; stored: { personalTokenHash: string; personalTokenEncrypted: string } } {
  const personalToken = randomBytes(16).toString('hex');
  const personalTokenHash = hashPersonalToken(personalToken);
  return { personalToken, stored: { personalTokenHash, personalTokenEncrypted: encryptSecretCopy('personal-link', personalTokenHash, personalToken) } };
}

interface CreatePlayerOptions {
  source: 'qr' | 'admin';
  actorWho: string;
  auditAction: string;
  /** The route's tournament (#1027); the current one when absent. */
  tournamentId?: string;
}

export function resolveInitialPlayerStatus(options: {
  source: 'qr' | 'admin';
  approvalMode: boolean;
  playerCap: number | null;
  waitlistEnabled: boolean;
  currentActiveCount: number;
}): 'active' | 'waitlist' | 'pending' {
  if (options.playerCap !== null && options.currentActiveCount >= options.playerCap) {
    if (options.waitlistEnabled) {
      return 'waitlist';
    }
    throw new AppError(409, ERROR_CODES.REGISTRATION_FULL);
  }

  if (options.source === 'qr' && options.approvalMode) {
    return 'pending';
  }

  return 'active';
}

/**
 * The one REG-004 matching rule: names compared ignoring case, diacritics and surrounding or
 * repeated whitespace. Used by the registration-time check and by the pair list.
 */
function normalizedNameSql(value: SQL | AnyColumn) {
  return sql`unaccent(lower(regexp_replace(trim(${value}), '[[:space:]]+', ' ', 'g')))`;
}

/**
 * REG-004 AC1: ids of existing players (any status, withdrawn included) with the same name, compared ignoring case
 * and diacritics (and surrounding/repeated whitespace), the same age and the same sex. Same names are common in a
 * village, so the three together make a possible duplicate; a record without an age or without a sex is never one.
 */
export async function findPossibleDuplicates(
  db: Db,
  candidate: { name: string; age: number | null; sex: string | null },
  tournamentId?: string,
): Promise<string[]> {
  if (candidate.age === null || candidate.sex === null) return [];
  const tid = await scopeTournamentId(db, tournamentId);
  const rows = await db
    .select({ id: players.id })
    .from(players)
    .where(
      and(
        sql`${normalizedNameSql(players.name)} = ${normalizedNameSql(sql`${candidate.name}`)}`,
        eq(players.age, candidate.age),
        eq(players.sex, candidate.sex),
        eq(players.tournamentId, tid),
      ),
    );
  return rows.map((r) => r.id);
}

export interface DuplicatePairPlayer {
  id: string;
  name: string;
  nickname: string | null;
  age: number | null;
  sex: string | null;
  status: string;
  source: string;
  divisionId: string | null;
  createdAt: Date;
}

export interface DuplicatePair {
  reason: 'same_name_and_age';
  a: DuplicatePairPlayer;
  b: DuplicatePairPlayer;
}

/**
 * REG-004 AC2 (admin sees flagged pairs): every pair of players matching the rule above, computed
 * from the current data in one query (so an edited name or age updates the list; `is_duplicate` is
 * only the registration-time hint). Each pair appears once (a is the earlier registration), ordered
 * by Slovak collation of the name, then registration time and id. Three identical players give
 * three pairs, as the spec speaks of pairs.
 */
export async function listDuplicatePairs(db: Db, tournamentId?: string): Promise<DuplicatePair[]> {
  const tid = await scopeTournamentId(db, tournamentId);
  const rows = await db.execute(sql`
    SELECT
      a.id AS a_id, a.name AS a_name, a.nickname AS a_nickname, a.age AS a_age, a.sex AS a_sex, a.status AS a_status,
      a.source AS a_source, a.division_id AS a_division_id, a.created_at AS a_created_at,
      b.id AS b_id, b.name AS b_name, b.nickname AS b_nickname, b.age AS b_age, b.sex AS b_sex, b.status AS b_status,
      b.source AS b_source, b.division_id AS b_division_id, b.created_at AS b_created_at
    FROM players a
    JOIN players b
      ON a.age IS NOT NULL AND a.age = b.age
     AND a.sex IS NOT NULL AND a.sex = b.sex
     AND ${normalizedNameSql(sql`a.name`)} = ${normalizedNameSql(sql`b.name`)}
     AND (a.created_at, a.id) < (b.created_at, b.id)
     AND b.tournament_id = a.tournament_id
    WHERE a.tournament_id = ${tid}
    ORDER BY a.name COLLATE "sk_sk_icu" ASC, b.name COLLATE "sk_sk_icu" ASC,
             a.created_at ASC, a.id ASC, b.created_at ASC, b.id ASC
  `);
  type Row = Record<string, unknown>;
  const pick = (r: Row, k: string): DuplicatePairPlayer => ({
    id: r[`${k}_id`] as string,
    name: r[`${k}_name`] as string,
    nickname: (r[`${k}_nickname`] as string | null) ?? null,
    age: r[`${k}_age`] === null || r[`${k}_age`] === undefined ? null : Number(r[`${k}_age`]),
    sex: (r[`${k}_sex`] as string | null) ?? null,
    status: r[`${k}_status`] as string,
    source: r[`${k}_source`] as string,
    divisionId: (r[`${k}_division_id`] as string | null) ?? null,
    createdAt: new Date(r[`${k}_created_at`] as string | Date),
  });
  return (rows.rows as Row[]).map((r) => ({ reason: 'same_name_and_age' as const, a: pick(r, 'a'), b: pick(r, 'b') }));
}

async function createPlayerInPool(
  db: Db,
  input: AddPlayerInput,
  options: CreatePlayerOptions,
) {
  const nameChoice = readNameChoice(input); // REG-008 items 1, 2 and 14
  return await db.transaction(async (tx) => {
    // Lock first, then read: the registration lock comes before the player-cap count and the
    // duplicate check, so an import or another registration cannot slip in between.
    await lockRegistrations(tx as unknown as Db);

    // Check player cap, waitlist, and approval mode (REG-005 AC1, AC2)
    const tournament = await scopeTournament(tx as unknown as Db, options.tournamentId);
    const settings = tournament.settings ? JSON.parse(tournament.settings) : {};
    const playerCap = typeof settings.playerCap === 'number' ? settings.playerCap : null;
    const waitlistEnabled = Boolean(settings.waitlistEnabled);
    const approvalMode = Boolean(settings.approvalMode);

    let currentActiveCount = 0;
    if (playerCap !== null) {
      // Count active players already in the pool (excluding withdrawn, waitlist, and unapproved pending)
      const activePlayersCountRes = await tx
        .select({ count: sql<number>`count(*)` })
        .from(players)
        .where(and(eq(players.status, 'active'), eq(players.tournamentId, tournament.id)));

      currentActiveCount = Number(activePlayersCountRes[0]?.count ?? 0);
    }

    const assignedStatus = resolveInitialPlayerStatus({
      source: options.source,
      approvalMode,
      playerCap,
      waitlistEnabled,
      currentActiveCount,
    });

    // REG-008 item 2: under the registration lock, so two players cannot take one nickname at the same moment.
    await assertNicknameFree(tx as unknown as Db, tournament.id, nameChoice.nickname);

    // REG-003 AC2: 128-bit random token; its SHA-256 hash and an encrypted copy are stored.
    const { personalToken, stored: storedToken } = newPersonalToken();

    // REG-004 AC1: checked in the same transaction as the insert; accepted but flagged.
    const possibleDuplicates = await findPossibleDuplicates(tx as unknown as Db, { name: input.name, age: input.age, sex: input.sex ?? null }, tournament.id);

    // ADM-021 item 4: a player added by hand stands at the desk, so they are present at once, except on the waitlist.
    const arrivedAt = options.source === 'admin' && assignedStatus === 'active' ? new Date() : null;

    const [inserted] = await (tx as unknown as Db).insert(players).values({
      name: input.name.trim(),
      ...nameChoice,
      age: input.age,
      sex: input.sex,
      phone: input.phone ?? null,
      email: input.email ?? null,
      status: assignedStatus,
      source: options.source,
      tournamentId: tournament.id, // ADM-011 item 7
      divisionId: null, // REG-006 AC1: new players always enter the shared pool
      phase: await latestPhase(tx as unknown as Db, tournament.id, 'regular'), // REG-006 items 1 and 4: the normal pool, its latest phase
      ...storedToken,
      isDuplicate: possibleDuplicates.length > 0,
      arrivedAt,
    }).returning({
      id: players.id,
      name: players.name,
      showName: players.showName,
      nickname: players.nickname,
      age: players.age,
      sex: players.sex,
      phone: players.phone,
      email: players.email,
      status: players.status,
      source: players.source,
      divisionId: players.divisionId,
      isDuplicate: players.isDuplicate,
      arrivedAt: players.arrivedAt,
      createdAt: players.createdAt,
      updatedAt: players.updatedAt,
    });

    await auditService.record(tx as unknown as Db, {
      who: options.actorWho,
      what: options.auditAction,
      before: null,
      after: inserted as unknown as Record<string, unknown>,
      playerId: inserted.id,
    });

    // DET-001 items 1 and 2: looked up in the SSTZ register later, in the background; it can neither delay nor fail this.
    await queueNewPlayers(tx as unknown as Db, [inserted.id]);

    // No arrival time here: the public registration answers with this object too (PRV-001 item 7).
    return {
      player: {
        id: inserted.id,
        name: inserted.name,
        showName: inserted.showName,
        nickname: inserted.nickname,
        age: inserted.age,
        sex: inserted.sex,
        phone: inserted.phone,
        email: inserted.email,
        status: inserted.status,
        source: inserted.source,
        divisionId: inserted.divisionId,
        isDuplicate: inserted.isDuplicate,
        createdAt: inserted.createdAt,
        updatedAt: inserted.updatedAt,
      },
      personalToken,
    };
  });
}

export async function registerPlayer(db: Db, input: AddPlayerInput, tournamentId?: string) {
  return createPlayerInPool(db, input, {
    tournamentId,
    source: 'qr',
    actorWho: 'player.register',
    auditAction: 'player.register',
  });
}

export async function addPlayerByHand(db: Db, input: AddPlayerInput, actorWho = 'admin@tournaments.sk', isPublicRegistration = false, tournamentId?: string) {
  return createPlayerInPool(db, input, {
    tournamentId,
    source: isPublicRegistration ? 'qr' : 'admin',
    actorWho,
    auditAction: isPublicRegistration ? 'player.register' : 'player.add_admin',
  });
}

/** The sex values an edit can set: the add form's (`addPlayerSchema`). */
const EDIT_SEX_VALUES: readonly string[] = ['M', 'F', 'other'];

export async function editPlayer(db: Db, playerId: string, input: EditPlayerInput, actorWho = 'admin@tournaments.sk', tournamentId?: string) {
  return await db.transaction(async (tx) => {
    const changesNameChoice = input.showName !== undefined || input.nickname !== undefined;
    // REG-008 item 2: the clash check needs the registration lock, which comes before any row (the one lock order).
    // A return to active needs it too: "next phase" holds it while it moves the players (DIV-012 item 3).
    if (changesNameChoice || input.status === 'active') await lockRegistrations(tx as unknown as Db);
    const tid = await scopeTournamentId(tx as unknown as Db, tournamentId);
    // REG-005: lock the row first, so an edit read before a withdrawal or an accept made at the same moment cannot
    // write its stale view over them; it waits for them and then checks the status they left.
    const [existing] = await tx.select().from(players).where(playerOf(playerId, tid)).limit(1).for('update');
    // PRV-004: a deleted player is not found, so an edit from an older screen cannot put personal data back.
    if (!existing || existing.personalTokenHash === DELETED_TOKEN_HASH) {
      return null;
    }

    // An empty phone or email clears it (as in the add form); a stored value is the trimmed one.
    const blankToNull = (v: string | null | undefined) => (v === undefined ? undefined : v === null || v.trim() === '' ? null : v.trim());
    const trimmedOrNull = (v: string | null) => (v === null || v.trim() === '' ? null : v.trim());
    // A value equal to the stored one (outer spaces ignored) is unchanged: it is neither checked nor written.
    const changedOnly = (v: string | null | undefined, stored: string | null) => (v === undefined || v === trimmedOrNull(stored) ? undefined : v);
    const phone = changedOnly(blankToNull(input.phone), existing.phone);
    const email = changedOnly(blankToNull(input.email), existing.email);
    // REG-002 AC1 limits apply to a phone or email that changes, not to unchanged older data.
    if (phone !== undefined && phone !== null && !phoneValueSchema.safeParse(phone).success) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'phone');
    }
    if (email !== undefined && email !== null && !emailValueSchema.safeParse(email).success) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'email');
    }
    // PRV-003: an age or sex sent back as stored (empty after the event included) is left alone. A change must meet the
    // add form's limits; it cannot empty a stored value (removing them is PRV-003's own action).
    const age = input.age === undefined || input.age === existing.age ? undefined : input.age;
    const sex = input.sex === undefined || input.sex === trimmedOrNull(existing.sex) ? undefined : input.sex;
    if (age !== undefined && (age === null || age < 4 || age > 100)) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'age');
    }
    if (sex !== undefined && (sex === null || !EDIT_SEX_VALUES.includes(sex))) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'sex');
    }
    // DIV-003 AC2: an edit cannot move a player; moving has its own endpoints with all the checks.
    if (input.divisionId !== undefined && input.divisionId !== existing.divisionId) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'divisionId');
    }
    // REG-005 AC2: a pending or waitlisted player becomes active only through accept (lock, cap, audit).
    if (input.status === 'active' && (existing.status === 'pending' || existing.status === 'waitlist')) {
      throw new AppError(409, ERROR_CODES.INVALID_STATE, 'status');
    }
    // DIV-009 (#292): a withdrawal goes through the withdraw route only: it walks over the unplayed matches and writes
    // its audit. A withdrawn player returns to active only without a group place, since his matches are given away.
    if (input.status === 'withdrawn' && existing.status !== 'withdrawn') {
      throw new AppError(409, ERROR_CODES.INVALID_STATE, 'status');
    }
    const reactivated = input.status === 'active' && existing.status === 'withdrawn';
    if (reactivated) {
      const [place] = await tx.select({ id: groupMemberships.id }).from(groupMemberships).where(eq(groupMemberships.playerId, playerId)).limit(1);
      if (place) throw new AppError(409, ERROR_CODES.INVALID_STATE, 'status');
      await assertPlaceUnderCap(tx as unknown as Db, tid);
    }

    // REG-008 items 2 and 14: a field left out keeps its stored value; a shown name clears the nickname. A nickname equal
    // to the stored one is unchanged and, like a phone or email, not checked again.
    const sentNickname = input.nickname === undefined ? existing.nickname : normaliseNickname(input.nickname ?? '');
    const hidden = (input.showName ?? existing.showName) === false;
    const nicknameUnchanged = hidden && !existing.showName && sentNickname === existing.nickname;
    const nameChoice = changesNameChoice && !nicknameUnchanged ? readNameChoice({ showName: !hidden, nickname: sentNickname }) : null;
    if (nameChoice) await assertNicknameFree(tx as unknown as Db, tid, nameChoice.nickname, playerId);

    const updateData: Record<string, unknown> = { ...nameChoice };
    if (input.name !== undefined) updateData.name = input.name;
    if (age !== undefined) updateData.age = age;
    if (sex !== undefined) updateData.sex = sex;
    if (phone !== undefined) updateData.phone = phone;
    if (email !== undefined) updateData.email = email;
    if (input.status !== undefined) updateData.status = input.status;
    // REG-007 Default: he comes back like a new player: in the latest phase of their pool (DIV-012 item 1), in no division and not placed
    // by hand. The arrival time stays (ADM-021 Default).
    if (reactivated) Object.assign(updateData, { divisionId: null, divisionManual: false, phase: await latestPhase(tx as unknown as Db, tid, playerPoolOf(existing)) });
    updateData.updatedAt = new Date();

    await tx.update(players).set(updateData).where(eq(players.id, playerId));

    const [updated] = await tx.select().from(players).where(eq(players.id, playerId)).limit(1);

    // DET-001 item 1: a new name is looked up again; age and sex only order the people already found (DET-010 item 3).
    if (updated.name !== existing.name) await requeueRenamedPlayer(tx as unknown as Db, playerId, { from: existing.name, to: updated.name });
    else if (age !== undefined || sex !== undefined) await refreshLicences(tx as unknown as Db, { playerIds: [playerId] });

    await auditService.record(tx as unknown as Db, {
      who: actorWho,
      what: 'player.edit',
      before: sanitizePlayerRecord(existing) as Record<string, unknown>,
      after: sanitizePlayerRecord(updated) as Record<string, unknown>,
      playerId: updated.id,
    });

    return sanitizePlayerRecord(updated);
  });
}

/**
 * ADM-018 (#1323): marks or unmarks a club player through the older route, kept for screens that are still open. A change
 * of the state (`setMemberState`) under the old names: the refusal's field and the audit kind are `clubPlayer` and
 * `player.club_player`. Unmarking an SSTZ player changes nothing: they are not a club player.
 */
export async function setClubPlayer(db: Db, playerId: string, clubPlayer: boolean, actorWho = 'admin@tournaments.sk', tournamentId?: string) {
  return changeMemberState(db, playerId, (now) => (clubPlayer ? 'club' : now === 'club' ? 'off' : now), 'clubPlayer', actorWho, tournamentId);
}

/**
 * ADM-022 (#1669): sets a player to Off, Klub or SSTZ. Returns null for an unknown or deleted player.
 *
 * Between Off and Klub it follows ADM-018: allowed until the bracket is confirmed (a division in stage `playoffs` or
 * `completed` refuses it).
 *
 * To or from SSTZ the player changes pool (DIV-015, items 3 and 4): they leave their category and group, lose the mark
 * "moved by hand" and join the latest phase of the other pool; the attendance stays. Refused (409 `INVALID_STATE`, field
 * `state`) for a withdrawn player, one who has played, and one whose locked group would keep fewer than 2 players.
 *
 * Locks, in the one order (see `lockDivisions`): the registration lock (the phase, as "next phase" holds it), every
 * division, the queues when matches or deciders can change, then the player row. The audit entry holds ids and states,
 * never the name.
 */
export async function setMemberState(db: Db, playerId: string, state: MemberState, actorWho = 'admin@tournaments.sk', tournamentId?: string) {
  return changeMemberState(db, playerId, () => state, 'state', actorWho, tournamentId);
}

async function changeMemberState(
  db: Db,
  playerId: string,
  next: (now: MemberState) => MemberState,
  field: 'state' | 'clubPlayer',
  actorWho: string,
  tournamentId?: string,
) {
  return await db.transaction(async (tx) => {
    const t = tx as unknown as Db;
    const tid = await scopeTournamentId(t, tournamentId);
    await lockRegistrations(t);
    // Every division lock: a move this waits for can change the player's division, and locking the new one while holding
    // the old one could deadlock. The state itself changes only under these locks.
    await lockAllDivisions(t, tid);
    const [now] = await tx.select().from(players).where(playerOf(playerId, tid)).limit(1);
    if (!now || now.personalTokenHash === DELETED_TOKEN_HASH) return null;
    const before = memberStateOf(now);
    const after = next(before);
    const changesPool = poolOfState(before) !== poolOfState(after);
    // A tie is among eligible players only (BRK-003 item 4): the club mark may close the tie of deciders still to play.
    let deciders = false;
    if (changesPool) await lockTableQueues(tx, tid);
    else if (now.divisionId !== null) deciders = await lockQueuesForDeciders(tx, tid, now.divisionId);
    const [existing] = await tx.select().from(players).where(playerOf(playerId, tid)).limit(1).for('update');
    // PRV-004: a deleted player is not found.
    if (!existing || existing.personalTokenHash === DELETED_TOKEN_HASH) return null;
    if (existing.divisionId) {
      const [division] = await tx.select({ stage: divisions.stage }).from(divisions).where(eq(divisions.id, existing.divisionId)).limit(1);
      if (division && (division.stage === 'playoffs' || division.stage === 'completed')) {
        throw new AppError(409, ERROR_CODES.INVALID_STATE, field);
      }
    }
    if (before === after) return sanitizePlayerRecord(existing);

    if (changesPool) {
      if (existing.status === 'withdrawn') throw new AppError(409, ERROR_CODES.INVALID_STATE, field);
      // Read before the change, so the player's own old phase does not count for the other pool.
      const phase = await latestPhase(t, tid, poolOfState(after));
      const left = await leaveCategory(tx, playerId, tid, field, actorWho);
      const [updated] = await tx
        .update(players)
        .set({ ...memberStateColumns(after), divisionId: null, divisionManual: false, phase, updatedAt: new Date() })
        .where(eq(players.id, playerId))
        .returning();
      await auditService.record(t, {
        who: actorWho,
        what: 'player.member_state',
        before: { state: before, divisionId: existing.divisionId, groupId: left.groupId, phase: existing.phase },
        after: { state: after, divisionId: null, groupId: null, phase, removedMatches: left.removedMatches },
        playerId,
      });
      return sanitizePlayerRecord(updated);
    }

    if (existing.divisionId) await noteTieDepartures(t, existing.divisionId, playerId, after === 'club' ? 'leaves' : 'returns');
    const [updated] = await tx.update(players).set({ ...memberStateColumns(after), updatedAt: new Date() }).where(eq(players.id, playerId)).returning();
    await auditService.record(t, {
      who: actorWho,
      ...(field === 'clubPlayer'
        ? { what: 'player.club_player', before: { clubPlayer: before === 'club' }, after: { clubPlayer: after === 'club' } }
        : { what: 'player.member_state', before: { state: before }, after: { state: after } }),
      playerId,
    });
    if (deciders) await refillTableQueues(tx, { tournamentId: tid, actorWho });
    return sanitizePlayerRecord(updated);
  });
}

/**
 * ADM-021 (#1477): marks a player as present, or takes the mark back. Only an active player has the mark (409
 * `INVALID_STATE`, field `arrived`). Marking a player who is already present changes nothing and keeps the first time,
 * so two organisers can tick at once: the row lock makes the second one read what the first one stored. The audit
 * entry holds the flag only, never the name. Returns null for an unknown player.
 */
export async function setArrived(db: Db, playerId: string, arrived: boolean, actorWho = 'admin@tournaments.sk', tournamentId?: string) {
  return await db.transaction(async (tx) => {
    const t = tx as unknown as Db;
    const tid = await scopeTournamentId(t, tournamentId);
    const [existing] = await tx.select().from(players).where(playerOf(playerId, tid)).limit(1).for('update');
    // PRV-004: a deleted player is not found, so a tick from an older screen cannot store a time about them again.
    if (!existing || existing.personalTokenHash === DELETED_TOKEN_HASH) return null;
    if (existing.status !== 'active') throw new AppError(409, ERROR_CODES.INVALID_STATE, 'arrived');
    const wasArrived = existing.arrivedAt !== null;
    if (wasArrived === arrived) return sanitizePlayerRecord(existing);
    const now = new Date();
    const [updated] = await tx.update(players).set({ arrivedAt: arrived ? now : null, updatedAt: now }).where(eq(players.id, playerId)).returning();
    await auditService.record(t, {
      who: actorWho,
      what: 'player.arrived',
      before: { arrived: wasArrived },
      after: { arrived },
      playerId,
    });
    return sanitizePlayerRecord(updated);
  });
}

/** What "add a player" and "Nový odkaz" answer about the link: the raw token only in the first answer, null in a repeat. */
export interface PersonalLinkAnswer {
  personalToken: string | null;
  tournamentId: string;
}

/**
 * REG-007 items 9 and 10 (#1632): replaces the player's personal link. The old token stops working because its hash is
 * gone; the new one is returned, and its hash and encrypted copy replace the old ones (PRV-005 items 1 and 10). The row is locked first, so a deletion
 * at the same moment is either seen here (null, as for an unknown player) or runs afterwards and removes the new hash
 * too. `updatedAt`, the record's version, stays: nothing an admin's open screen shows has changed.
 */
export async function renewPersonalLink(db: Db, playerId: string, actorWho = 'admin@tournaments.sk', tournamentId?: string): Promise<PersonalLinkAnswer | null> {
  return await db.transaction(async (tx) => {
    const t = tx as unknown as Db;
    const tid = await scopeTournamentId(t, tournamentId);
    const [existing] = await tx.select({ hash: players.personalTokenHash }).from(players).where(playerOf(playerId, tid)).limit(1).for('update');
    if (!existing || existing.hash === DELETED_TOKEN_HASH) return null;
    const { personalToken, stored } = newPersonalToken();
    await tx.update(players).set(stored).where(eq(players.id, playerId));
    await auditService.record(t, { who: actorWho, what: 'player.personal_link', before: null, after: null, playerId });
    return { personalToken, tournamentId: tid };
  });
}

/**
 * REG-007 items 13 to 15 (#1643), "Odkaz a QR": the player's current link, read from its encrypted copy; nothing about the
 * link changes. Null for an unknown or deleted player; no readable copy is `409 LINK_COPY_UNAVAILABLE`. The audit entry
 * (the player's id only) is written in the same transaction, so a link is never shown without one. The row is locked, so
 * a deletion at the same moment is either seen here or runs afterwards and cleans the entry too.
 */
export async function showPersonalLink(db: Db, playerId: string, actorWho = 'admin@tournaments.sk', tournamentId?: string): Promise<{ personalToken: string; tournamentId: string } | null> {
  return await db.transaction(async (tx) => {
    const t = tx as unknown as Db;
    const tid = await scopeTournamentId(t, tournamentId);
    const [existing] = await tx
      .select({ hash: players.personalTokenHash, copy: players.personalTokenEncrypted })
      .from(players)
      .where(playerOf(playerId, tid))
      .limit(1)
      .for('update');
    if (!existing || existing.hash === DELETED_TOKEN_HASH) return null;
    const personalToken = decryptSecretCopy('personal-link', existing.hash, existing.copy);
    if (personalToken === null) throw new AppError(409, ERROR_CODES.LINK_COPY_UNAVAILABLE);
    await auditService.record(t, { who: actorWho, what: 'player.personal_link_show', before: null, after: null, playerId });
    return { personalToken, tournamentId: tid };
  });
}

export type ImportRowStatus = 'valid' | 'invalid' | 'possible_duplicate';
export type ImportRowReason =
  | 'MISSING_FIELDS'
  | 'NAME_INVALID'
  | 'AGE_INVALID'
  | 'SEX_INVALID'
  /** ADM-019 item 2: the optional fourth cell "Klub" holds something other than `áno`/`ano`/`nie` or nothing. */
  | 'CLUB_INVALID'
  /** REG-007 item 6: the optional fifth cell breaks the length limits or holds an entry of the prohibited-word list (REG-008 item 15). */
  | 'NICKNAME_INVALID'
  /** REG-007 item 6: the nickname is a player's nickname or real name, or that of an earlier row of the same file. */
  | 'NICKNAME_TAKEN'
  | 'PARENT_CONFIRMATION_REQUIRED'
  | 'SAME_NAME_AGE_AS_EXISTING_PLAYER'
  | 'SAME_NAME_AGE_AS_EARLIER_ROW';

export interface ImportPreviewRow {
  /** 1-based line number in the submitted content (blank lines and a header row count). */
  rowNumber: number;
  name: string;
  age: number | null;
  /** The age cell as typed, only when it cannot be read as a number from 4 to 100 (so the admin can see it). */
  ageText?: string;
  sex: string | null;
  /** ADM-019 item 2: the mark the fourth cell "Klub" sets (ADM-018); an empty or missing cell is false. */
  clubPlayer: boolean;
  /** ADM-022 item 7: the state the fourth cell sets: `áno` is Klub, `sstz` is SSTZ, `nie` or an empty cell is Off. */
  memberState: MemberState;
  /** REG-007 item 6: the nickname of the fifth cell (the player's real name is then hidden), or null for none. */
  nickname: string | null;
  status: ImportRowStatus;
  reason?: ImportRowReason;
  /** Possible duplicate of this existing player (id only, no contact details). */
  matchesPlayerId?: string;
  /** Possible duplicate of this earlier row of the same file. */
  matchesRowNumber?: number;
}

export interface ImportExecuteResult {
  importedCount: number;
  /** Imported rows that were flagged as possible duplicates (REG-004). */
  duplicateCount: number;
  /** Imported rows put on the waitlist because the player cap was full (REG-005 AC1). */
  waitlistedCount: number;
  /** Rows not imported: row number and a reason code only, no personal data. */
  errors: Array<{ rowNumber: number; reason: string }>;
}

export interface ImportOptions {
  /** The admin confirms a parent or guardian agreed for every imported player under 16 (REG-002 AC6). */
  parentConfirmed?: boolean;
  /** The route's tournament (#1027): duplicates are checked and rows saved in it; the current one when absent. */
  tournamentId?: string;
}

/** Upper bound on data rows in one import (an event has about 70 players, at most 100). */
export const MAX_IMPORT_ROWS = 500;

const HEADER_AGE_CELLS = new Set(['age', 'vek']);
function foldImportToken(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

// Accepted sex values for pasted/CSV lists, compared ignoring case and diacritics. The Slovak
// words are those of the registration form (locales/sk/registration.json: Muž, Žena, Neuvádzať)
// plus "iné". The stored codes are the ones of the manual add (M, F, other). Reused by #349.
const IMPORT_SEXES = new Map<string, 'M' | 'F' | 'other'>([
  ['m', 'M'], ['muz', 'M'], ['male', 'M'],
  ['f', 'F'], ['z', 'F'], ['zena', 'F'], ['female', 'F'],
  ['other', 'other'], ['ine', 'other'], ['neuvadzat', 'other'],
]);

/** Maps an imported sex cell to its stored code, or null when it is not an accepted value. */
export function mapImportSex(value: string): 'M' | 'F' | 'other' | null {
  return IMPORT_SEXES.get(foldImportToken(value)) ?? null;
}

// ADM-019 item 2 and its Default: the optional fourth cell "Klub", compared ignoring case and diacritics
// (`áno`, `ano`, `Áno`, `nie`). A header row is recognised by its second cell and never reaches this map,
// so any other non-empty value makes the row invalid (`CLUB_INVALID`), as an unknown sex cell does.
// ADM-022 item 7: `sstz` puts the player in the SSTZ pool.
const IMPORT_STATE_VALUES = new Map<string, MemberState>([
  ['', 'off'], ['ano', 'club'], ['nie', 'off'], ['sstz', 'sstz'],
]);

/**
 * ADM-019 item 2, ADM-022 item 7: maps an imported "Klub" cell to the player's state, or null when the cell holds
 * something else (the row is then invalid with `CLUB_INVALID`). An empty or missing cell is Off.
 */
export function mapImportState(value: string): MemberState | null {
  return IMPORT_STATE_VALUES.get(foldImportToken(value)) ?? null;
}

/** Splits a line on one delimiter. A quote is special only at the start of a cell ("" inside is a quote). */
function splitImportLineOn(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"' && cur.trim() === '') {
      // an opening quote may follow spaces; the spaces are dropped
      cur = '';
      inQuotes = true;
    } else if (ch === delimiter) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

/**
 * Splits one line into cells. The delimiter is the first of tab, semicolon, comma that gives at
 * least three cells (name, age, sex) outside quotes, so "Novák, Ján;30;M" and an Excel tab paste
 * keep their commas while a stray semicolon in a comma file does not split it.
 */
function splitImportLine(line: string): string[] {
  for (const delimiter of ['\t', ';']) {
    const cells = splitImportLineOn(line, delimiter);
    if (cells.length >= 3) return cells;
  }
  return splitImportLineOn(line, ',');
}

/** An unpaired UTF-16 surrogate cannot be stored in Postgres JSON/text; such a name is invalid. */
function hasLoneSurrogate(value: string): boolean {
  return /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(value);
}

interface ParsedImportRow {
  rowNumber: number;
  name: string;
  age: number | null;
  ageText?: string;
  sex: string | null;
  /** ADM-019 item 2, ADM-022 item 7: the fourth cell "Klub"; Off when the cell is empty or missing. */
  memberState: MemberState;
  /** REG-007 item 6: the fifth cell, in its stored form; null when the cell is empty or missing. */
  nickname: string | null;
  invalidReason?: ImportRowReason;
}

function parseImportContent(content: string, options: ImportOptions = {}): ParsedImportRow[] {
  const text = content.replace(/^\uFEFF/, '');
  const lines = text.split(/\r\n|\n|\r/);
  const rows: ParsedImportRow[] = [];
  let headerChecked = false;

  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() === '') continue;
    const cells = splitImportLine(lines[i]);

    if (!headerChecked) {
      headerChecked = true;
      // Optional header row: the second cell is "age" or "vek" (ADM-019 Default: still its second cell only,
      // whatever its fourth cell reads).
      if (cells.length >= 2 && HEADER_AGE_CELLS.has(foldImportToken(cells[1]))) {
        continue;
      }
    }

    if (rows.length >= MAX_IMPORT_ROWS) {
      throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'content');
    }

    const rowNumber = i + 1;
    const name = cells[0] ?? '';
    const ageText = cells[1] ?? '';
    const sexText = cells[2] ?? '';
    // ADM-019 item 2: the optional fourth cell "Klub"; missing is the same as empty, so a three-cell file reads as before.
    const clubText = cells[3] ?? '';
    // REG-007 item 6: the optional fifth cell, the nickname; missing is the same as empty.
    const nickname = (cells[4] ?? '') === '' ? null : normaliseNickname(cells[4]);
    const age = /^\d{1,3}$/.test(ageText) ? Number(ageText) : null;
    const sex = mapImportSex(sexText);
    const state = mapImportState(clubText);

    let invalidReason: ImportRowReason | undefined;
    if (cells.length < 3) invalidReason = 'MISSING_FIELDS';
    else if (name.length < 1 || name.length > 80 || name.includes('\u0000') || hasLoneSurrogate(name)) invalidReason = 'NAME_INVALID';
    else if (age === null || age < 4 || age > 100) invalidReason = 'AGE_INVALID';
    else if (sex === null) invalidReason = 'SEX_INVALID';
    else if (state === null) invalidReason = 'CLUB_INVALID';
    else if (nickname !== null && nicknameProblem(nickname) !== null) invalidReason = 'NICKNAME_INVALID';
    else if (age < 16 && !options.parentConfirmed) invalidReason = 'PARENT_CONFIRMATION_REQUIRED';

    rows.push({
      rowNumber,
      name,
      age,
      ...(age === null || age < 4 || age > 100 ? { ageText: ageText.slice(0, 20) } : {}),
      sex: sex ?? (sexText || null),
      memberState: state ?? 'off',
      nickname,
      invalidReason,
    });
  }
  return rows;
}

/**
 * REG-007 item 6: a row whose nickname is a player's nickname or real name, or that of an earlier row, is invalid
 * (`NICKNAME_TAKEN`). Only earlier rows that would be saved count. A row's own real name never clashes with its
 * nickname, and a real name is never refused (REG-008 item 10).
 */
async function markTakenNicknames(db: Db, tournamentId: string, rows: ParsedImportRow[]): Promise<void> {
  if (!rows.some((r) => r.nickname !== null)) return;
  const taken = await takenNameKeys(db, tournamentId);
  for (const row of rows) {
    if (row.invalidReason) continue;
    if (row.nickname !== null && taken.has(nicknameKey(row.nickname))) {
      row.invalidReason = 'NICKNAME_TAKEN';
      continue;
    }
    taken.add(nicknameKey(row.name));
    if (row.nickname !== null) taken.add(nicknameKey(row.nickname));
  }
}

/**
 * REG-007 AC2 (ADM-019 item 2): classifies every row as valid, invalid (with a reason code) or a possible
 * duplicate, saving nothing. Each row carries the state of its optional fourth cell "Klub" (`memberState`; `clubPlayer` says the same for Klub alone).
 * Duplicates use the one REG-004 rule (normalizedNameSql + same age and sex,
 * any status) against existing players and against earlier rows of the same file, in one query.
 */
export async function previewBulkImport(db: Db, content: string, options: ImportOptions = {}): Promise<ImportPreviewRow[]> {
  const tid = await scopeTournamentId(db, options.tournamentId);
  const parsed = parseImportContent(content, options);
  await markTakenNicknames(db, tid, parsed);
  const candidates = parsed.filter((r) => !r.invalidReason);

  const matches = new Map<number, { existingId: string | null; earlierRow: number | null }>();
  if (candidates.length > 0) {
    const result = await db.execute(sql`
      WITH r AS (
        SELECT * FROM jsonb_to_recordset(${JSON.stringify(candidates.map((c) => ({ rn: c.rowNumber, name: c.name, age: c.age, sex: c.sex })))}::jsonb)
          AS t(rn int, name text, age int, sex text)
      )
      SELECT r.rn AS rn,
        (SELECT p.id FROM players p
          WHERE p.tournament_id = ${tid} AND r.age IS NOT NULL AND r.sex IS NOT NULL AND p.age = r.age AND p.sex = r.sex
            AND ${normalizedNameSql(sql`p.name`)} = ${normalizedNameSql(sql`r.name`)}
          ORDER BY p.created_at, p.id LIMIT 1) AS existing_id,
        (SELECT MIN(r2.rn) FROM r r2
          WHERE r2.rn < r.rn AND r2.age = r.age AND r.sex IS NOT NULL AND r2.sex = r.sex
            AND ${normalizedNameSql(sql`r2.name`)} = ${normalizedNameSql(sql`r.name`)}) AS earlier_row
      FROM r
    `);
    for (const row of result.rows as Array<Record<string, unknown>>) {
      matches.set(Number(row.rn), {
        existingId: (row.existing_id as string | null) ?? null,
        earlierRow: row.earlier_row === null || row.earlier_row === undefined ? null : Number(row.earlier_row),
      });
    }
  }

  return parsed.map((r): ImportPreviewRow => {
    const base = { rowNumber: r.rowNumber, name: r.name, age: r.age, ...(r.ageText !== undefined ? { ageText: r.ageText } : {}), sex: r.sex, clubPlayer: r.memberState === 'club', memberState: r.memberState, nickname: r.nickname };
    if (r.invalidReason) {
      return { ...base, status: 'invalid', reason: r.invalidReason };
    }
    const m = matches.get(r.rowNumber);
    if (m && (m.existingId || m.earlierRow !== null)) {
      return {
        ...base,
        status: 'possible_duplicate',
        reason: m.existingId ? 'SAME_NAME_AGE_AS_EXISTING_PLAYER' : 'SAME_NAME_AGE_AS_EARLIER_ROW',
        ...(m.existingId ? { matchesPlayerId: m.existingId } : {}),
        ...(m.earlierRow !== null ? { matchesRowNumber: m.earlierRow } : {}),
      };
    }
    return { ...base, status: 'valid' };
  });
}

/**
 * The registration lock (same key as createPlayerInPool): taken as the first statement of every
 * transaction that reads the cap or the duplicates and then inserts players. Released on commit.
 */
export async function lockRegistrations(tx: Db): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('players.duplicate-check'))`);
}

/**
 * REG-007 AC2-3: saves the valid and possible-duplicate rows of an import in ONE transaction.
 * Lock first, then read: the registration lock is taken first, then the request id, the cap and
 * the duplicates are read, so a concurrent registration or a repeated request cannot slip between.
 * A repeated request id returns the stored answer and imports nothing. The cap applies as for a
 * player added by hand (REG-005 AC1): past it rows go to the waitlist, or, with no waitlist, are not
 * imported (`REGISTRATION_FULL`). One audit entry with counts only, no personal data.
 */
export async function executeBulkImport(
  db: Db,
  content: string,
  actorWho = 'admin@tournaments.sk',
  options: ImportOptions & { requestId?: string; idempotency?: { service: IdempotencyService; route: string } } = {},
): Promise<ImportExecuteResult> {
  return await db.transaction(async (tx) => {
    const txDb = tx as unknown as Db;
    await lockRegistrations(txDb);

    const run = async (): Promise<ImportExecuteResult> => {
      const preview = await previewBulkImport(txDb, content, options);

      const tournament = await scopeTournament(txDb, options.tournamentId);
      const settings = tournament.settings ? JSON.parse(tournament.settings) : {};
      const playerCap = typeof settings.playerCap === 'number' ? settings.playerCap : null;
      const waitlistEnabled = Boolean(settings.waitlistEnabled);
      let activeCount = 0;
      if (playerCap !== null) {
        const [res] = await txDb
          .select({ count: sql<number>`count(*)` })
          .from(players)
          .where(and(eq(players.status, 'active'), eq(players.tournamentId, tournament.id)));
        activeCount = Number(res?.count ?? 0);
      }

      let duplicateCount = 0;
      let waitlistedCount = 0;
      let underSixteen = 0;
      const errors: Array<{ rowNumber: number; reason: string }> = [];
      const toInsert: Array<typeof players.$inferInsert> = [];

      for (const row of preview) {
        if (row.status === 'invalid') {
          errors.push({ rowNumber: row.rowNumber, reason: row.reason ?? 'INVALID_ROW' });
          continue;
        }

        let status: 'active' | 'waitlist' | 'pending';
        try {
          status = resolveInitialPlayerStatus({
            source: 'admin',
            approvalMode: false,
            playerCap,
            waitlistEnabled,
            currentActiveCount: activeCount,
          });
        } catch (err) {
          if (err instanceof AppError && err.code === ERROR_CODES.REGISTRATION_FULL) {
            errors.push({ rowNumber: row.rowNumber, reason: ERROR_CODES.REGISTRATION_FULL });
            continue;
          }
          throw err;
        }

        toInsert.push({
          tournamentId: tournament.id, // ADM-011 item 7
          name: row.name,
          age: row.age!,
          sex: row.sex!,
          status,
          source: 'admin',
          ...newPersonalToken().stored,
          isDuplicate: row.status === 'possible_duplicate',
          // ADM-019 item 2: the "Klub" cell's mark is saved with the player, in this one transaction (ADM-018 item 2).
          ...memberStateColumns(row.memberState),
          // REG-007 item 6: a nickname hides the real name; without one the real name is shown.
          showName: row.nickname === null,
          nickname: row.nickname,
        });
        if (status === 'active') activeCount++;
        if (status === 'waitlist') waitlistedCount++;
        if (row.status === 'possible_duplicate') duplicateCount++;
        if (row.age! < 16) underSixteen++;
      }

      // One multi-row insert (a 500-row import stays one statement). DIV-012 item 1, DIV-015 item 5: every row in the latest phase of its pool.
      if (toInsert.length > 0) {
        const phases = { regular: await latestPhase(txDb, tournament.id, 'regular'), sstz: await latestPhase(txDb, tournament.id, 'sstz') };
        const added = await txDb
          .insert(players)
          .values(toInsert.map((row) => ({ ...row, phase: phases[poolOfState(row.memberState ?? 'off')] })))
          .returning({ id: players.id });
        await queueNewPlayers(txDb, added.map((p) => p.id)); // DET-001 item 1
      }

      await auditService.record(txDb, {
        who: actorWho,
        what: 'player.import',
        before: null,
        after: {
          importedCount: toInsert.length,
          duplicateCount,
          waitlistedCount,
          skippedCount: errors.length,
          parentConfirmed: options.parentConfirmed === true,
          underSixteenImported: underSixteen,
        },
      });

      return { importedCount: toInsert.length, duplicateCount, waitlistedCount, errors };
    };

    if (!options.requestId) return run();
    // The reply is stored in this transaction (checkAndStore, only `tx` inside, commit right after),
    // after the lock, so a concurrent repeat finds it. Behind the route's middleware the claim is its own.
    // Fallback for direct callers (tests, scripts): this service polls up to 30 seconds for a claim
    // while the registration lock above is held, so routes MUST pass the middleware's own service.
    const service = options.idempotency?.service ?? createIdempotencyService(db);
    const route = options.idempotency?.route ?? routeKey('POST', '/api/admin/players/import/execute');
    const out = await service.checkAndStore(options.requestId, route, async () => ({ status: 201, body: await run() }), txDb);
    return out.body as ImportExecuteResult;
  });
}

/**
 * REG-005 item 1: refuses one more active player when the cap is full (409 `REGISTRATION_FULL`; the admin raises the cap
 * first). The caller holds the registration lock, so two of them cannot both take the last place.
 */
async function assertPlaceUnderCap(txDb: Db, tid: string): Promise<void> {
  const tournament = await scopeTournament(txDb, tid);
  const settings = tournament.settings ? JSON.parse(tournament.settings) : {};
  const playerCap = typeof settings.playerCap === 'number' ? settings.playerCap : null;
  if (playerCap !== null) {
    const [res] = await txDb
      .select({ count: sql<number>`count(*)` })
      .from(players)
      .where(and(eq(players.status, 'active'), eq(players.tournamentId, tid)));
    if (Number(res?.count ?? 0) >= playerCap) {
      throw new AppError(409, ERROR_CODES.REGISTRATION_FULL);
    }
  }
}

/**
 * REG-005 AC2: accepts a pending or waitlisted player: status `active`, in the shared pool
 * (divisionId stays null until a division is assigned). Lock first, then read the player and the
 * active count. Returns null when the player does not exist; an already active player is returned
 * unchanged (nothing audited); a withdrawn player is refused (`INVALID_STATE`); a full cap is
 * refused (`REGISTRATION_FULL`). The audit entry carries statuses only. The registration lock is taken first, as the
 * withdrawal and the merge take it (the one lock order), then the player row FOR UPDATE; a withdrawal that waits for the
 * same lock finds the row it was waiting for.
 */
export async function acceptPlayer(db: Db, playerId: string, actorWho = 'admin@tournaments.sk', tournamentId?: string) {
  return await db.transaction(async (tx) => {
    const txDb = tx as unknown as Db;
    await lockRegistrations(txDb);
    const tid = await scopeTournamentId(txDb, tournamentId);

    // Row lock too: a withdrawal that does not take the registration lock must not be overwritten.
    const [existing] = await txDb.select().from(players).where(playerOf(playerId, tid)).limit(1).for('update');
    if (!existing) return null;
    if (existing.status === 'active') return { id: existing.id, status: existing.status };
    if (existing.status === 'withdrawn') {
      throw new AppError(409, ERROR_CODES.INVALID_STATE);
    }

    await assertPlaceUnderCap(txDb, tid);

    // DIV-012 item 1 (#1317): a pending or waitlisted player becomes active in the latest phase, like a new one.
    await txDb.update(players).set({ status: 'active', phase: await latestPhase(txDb, existing.tournamentId, playerPoolOf(existing)), updatedAt: new Date() }).where(eq(players.id, playerId));
    await auditService.record(txDb, {
      who: actorWho,
      what: 'player.accept',
      before: { status: existing.status },
      after: { status: 'active' },
      playerId,
    });
    return { id: playerId, status: 'active' as const };
  });
}

export interface GetPlayersQuery {
  status?: string;
  divisionId?: string;
  q?: string;
  /** ADM-019 item 1: only the marked club players (true) or only the unmarked ones (false); absent means every player. */
  clubPlayer?: boolean;
  /** ADM-022 item 6: only the players in this state; absent means every player. */
  state?: MemberState;
  /** ADM-003 item 6: only the active players marked present (true) or only the active ones who are not (false). */
  arrived?: boolean;
}

/** `memberStateOf` in SQL. */
const memberStateSql = sql`CASE WHEN ${players.clubPlayer} THEN 'club' WHEN ${players.memberState} = 'sstz' THEN 'sstz' ELSE 'off' END`;

/** `playerPoolOf` in SQL. */
const playerPoolSql = sql`CASE WHEN ${players.memberState} = 'sstz' AND NOT ${players.clubPlayer} THEN 'sstz' ELSE 'regular' END`;

/**
 * DIV-012 item 1 (#1317), DIV-015 item 5: the latest phase of one pool of the tournament, the highest phase of its
 * divisions and players (1 when it has neither). A new player is stored in the normal pool's, an
 * imported SSTZ one in the SSTZ pool's (ADM-022 item 7).
 */
export async function latestPhase(db: Db, tournamentId: string, pool: PlayerPool): Promise<number> {
  const res = await db.execute(sql`
    SELECT greatest(
      coalesce((SELECT max(${divisions.phase}) FROM ${divisions} WHERE ${divisions.tournamentId} = ${tournamentId} AND ${divisions.pool} = ${pool}), 1),
      coalesce((SELECT max(${players.phase}) FROM ${players} WHERE ${players.tournamentId} = ${tournamentId} AND ${playerPoolSql} = ${pool}), 1)
    ) AS phase
  `);
  return Number((res.rows[0] as { phase?: unknown } | undefined)?.phase ?? 1);
}

export async function updatePlayersDivision(
  db: Db,
  playerIds: string[],
  targetDivisionId: string | null,
  options: { manual?: boolean } = {}
) {
  if (playerIds.length === 0) return;
  const setFields: { divisionId: string | null; divisionManual?: boolean; phase?: SQL; updatedAt: Date } = {
    divisionId: targetDivisionId,
    updatedAt: new Date(),
  };
  // DIV-012 Default (#1317): a player moved into a division takes that division's phase; out of a division they keep theirs.
  if (targetDivisionId !== null) {
    setFields.phase = sql`coalesce((SELECT ${divisions.phase} FROM ${divisions} WHERE ${divisions.id} = ${targetDivisionId}), ${players.phase})`;
  }
  if (targetDivisionId === null) {
    setFields.divisionManual = false;
  } else if (options.manual !== undefined) {
    setFields.divisionManual = options.manual;
  }
  await db.update(players).set(setFields).where(inArray(players.id, playerIds));
}

/**
 * A timestamp as ISO 8601 text. The raw query reads Postgres text ("2026-12-02 09:00:00.123456+00"), which some browsers
 * cannot parse, so the admin list sends the one format every client reads (REG-005 AC2: the review order).
 */
function isoTime(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  const text = String(value).trim().replace(' ', 'T').replace(/(\.\d{3})\d+/, '$1').replace(/([+-]\d{2})$/, '$1:00');
  const time = new Date(text);
  return Number.isNaN(time.getTime()) ? text : time.toISOString();
}

export async function getAdminPlayers(db: Db, query: GetPlayersQuery = {}, tournamentId?: string) {
  // ADM-011 items 3 and 4: only this tournament's players.
  const conditions: SQL[] = [eq(players.tournamentId, await scopeTournamentId(db, tournamentId))];

  if (query.status) {
    conditions.push(eq(players.status, query.status as typeof players.$inferSelect.status));
  }

  if (query.divisionId) {
    conditions.push(eq(players.divisionId, query.divisionId));
  }

  if (query.q) {
    conditions.push(searchRealNameOrNickname(players, query.q));
  }

  // ADM-019 item 1: the admin-only "Klub" filter on `players.club_player` (ADM-018 item 2).
  if (query.clubPlayer !== undefined) {
    conditions.push(eq(players.clubPlayer, query.clubPlayer));
  }

  // ADM-022 item 6: the filter by state, read as `memberStateOf` reads a row.
  if (query.state !== undefined) {
    conditions.push(sql`${memberStateSql} = ${query.state}`);
  }

  // ADM-003 item 6, ADM-021 item 3: attendance counts active players only; a withdrawn one keeps the stored time.
  if (query.arrived !== undefined) {
    // A deleted player's anonymous row (PRV-004) is nobody who could come.
    conditions.push(eq(players.status, 'active'), ne(players.personalTokenHash, DELETED_TOKEN_HASH), query.arrived ? isNotNull(players.arrivedAt) : isNull(players.arrivedAt));
  }

  const whereClause = sql`WHERE ${sql.join(conditions, sql` AND `)}`;

  // Order by name using ICU Slovak collation (`sk_sk_icu`) as per I18N-005 & ADM-003
  const result = await db.execute(sql`
    SELECT id, name, show_name as "showName", nickname, age, sex, phone, email, status, source, division_id as "divisionId", 
           division_manual as "divisionManual", phase,
           EXISTS (SELECT 1 FROM ${groupMemberships} gm WHERE gm.player_id = ${players}.id) AS "inGroup",
           personal_token_hash as "personalTokenHash", is_duplicate as "isDuplicate", club_player as "clubPlayer", member_state as "memberState",
           arrived_at as "arrivedAt", created_at as "createdAt", updated_at as "updatedAt"
    FROM ${players}
    ${whereClause}
    ORDER BY name COLLATE "sk_sk_icu" ASC
  `);

  return result.rows.map((row: Record<string, unknown>) => ({
    id: String(row.id),
    name: String(row.name),
    showName: Boolean(row.showName),
    nickname: row.nickname === null || row.nickname === undefined ? null : String(row.nickname),
    // REG-008 item 3: why the nickname does not look like one, or null; computed on read. Withdrawn players do not count.
    oddNickname: typeof row.nickname === 'string' && row.status !== 'withdrawn' ? oddNicknameReason(row.nickname) : null,
    age: row.age === null || row.age === undefined ? null : Number(row.age),
    sex: row.sex === null || row.sex === undefined ? null : String(row.sex),
    phone: row.phone ? String(row.phone) : null,
    email: row.email ? String(row.email) : null,
    status: String(row.status),
    source: String(row.source),
    divisionId: row.divisionId ? String(row.divisionId) : null,
    divisionManual: Boolean(row.divisionManual),
    phase: Number(row.phase ?? 1),
    // DIV-001 item 7 (#1333): placed in a group, so a pool division's count keeps the player where stored, as `startSet`.
    inGroup: Boolean(row.inGroup),
    personalTokenHash: String(row.personalTokenHash),
    isDuplicate: Boolean(row.isDuplicate),
    clubPlayer: Boolean(row.clubPlayer),
    // ADM-022: Off, Klub or SSTZ, for the organiser's console only (PRV-001 item 5).
    memberState: memberStateOf({ clubPlayer: Boolean(row.clubPlayer), memberState: row.memberState as MemberState }),
    arrivedAt: isoTime(row.arrivedAt),
    // PRV-004: the anonymous row of a deleted player who has results; it has no attendance (ADM-021).
    deleted: row.personalTokenHash === DELETED_TOKEN_HASH,
    createdAt: isoTime(row.createdAt),
    updatedAt: isoTime(row.updatedAt),
  }));
}

/**
 * REG-003 AC2/AC4: the player a personal link belongs to, found by the hash of its token. Null for an unknown
 * or deleted record (a merged-away duplicate is deleted, so its link stops working). Reads only the columns the
 * player page needs; the token and its hash never leave this function.
 */
export async function findPlayerByPersonalToken(db: Db, token: string, tournamentId?: string) {
  // REG-003 item 5: under a tournament's `/t/<id>/` only that tournament's players are found.
  const byToken = eq(players.personalTokenHash, hashPersonalToken(token));
  const [row] = await db
    // `clubPlayer` is read for the player's own page only (DSH-006, ADM-019 item 5): it leaves the server as the
    // derived `ineligible` flag, never as the mark itself (PRV-001 item 5).
    // `name` is the public name, on the player's own page too (REG-008 item 5).
    .select({ id: players.id, name: publicNameSql(players), status: players.status, divisionId: players.divisionId, tournamentId: players.tournamentId, clubPlayer: players.clubPlayer })
    .from(players)
    .where(tournamentId === undefined ? byToken : and(byToken, eq(players.tournamentId, tournamentId)))
    .limit(1);
  return row ?? null;
}

/**
 * ADM-011 item 4 (#1027): how many of `playerIds` (distinct) are players of tournament `tournamentId`. A route that
 * names players by id refuses the request (`404`) unless every one of them is, so another tournament's player is
 * never read or changed and the answer is the same as for an unknown id.
 */
export async function countPlayersInTournament(db: Db, playerIds: readonly string[], tournamentId: string): Promise<number> {
  const ids = [...new Set(playerIds)];
  if (ids.length === 0) return 0;
  const [row] = await db
    .select({ count: sql<number>`count(*)` })
    .from(players)
    .where(and(inArray(players.id, ids), eq(players.tournamentId, tournamentId)));
  return Number(row?.count ?? 0);
}
