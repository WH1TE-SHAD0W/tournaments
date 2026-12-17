import { type Db } from '../../lib/db.js';
import { players } from './schema.js';
import { eq, sql, inArray, and } from 'drizzle-orm';
import type { SQL, AnyColumn } from 'drizzle-orm';
import { searchName } from '../../lib/search.js';
import { createHash, randomBytes } from 'node:crypto';
import { auditService } from '../audit/service.js';
import { divisionsService } from '../divisions/service.js';
import { type AddPlayerInput, type EditPlayerInput } from './validation.js';
import { getOrCreateTournament } from '../tournament/service.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';

export function sanitizePlayerRecord(p: typeof players.$inferSelect | null) {
  if (!p) return null;
  return {
    id: p.id,
    name: p.name,
    age: p.age,
    sex: p.sex,
    phone: p.phone,
    email: p.email,
    status: p.status,
    source: p.source,
    divisionId: p.divisionId,
    divisionManual: p.divisionManual,
    isDuplicate: p.isDuplicate,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

export async function withdrawPlayer(db: Db, playerId: string, actorWho = 'admin@tournaments.sk') {
  return await db.transaction(async (tx) => {
    const [existing] = await tx.select().from(players).where(eq(players.id, playerId)).limit(1);
    if (!existing) {
      return null;
    }

    if (existing.status === 'withdrawn') {
      return sanitizePlayerRecord(existing);
    }

    // Call divisionsService across module boundaries (DIV-009)
    const { unlocked } = await divisionsService.removePlayerFromUnlockedGroup(tx as unknown as Db, playerId);

    await tx.update(players).set({
      status: 'withdrawn',
      ...(unlocked ? { divisionId: null, divisionManual: false } : {}),
      updatedAt: new Date(),
    }).where(eq(players.id, playerId));

    const [updated] = await tx.select().from(players).where(eq(players.id, playerId)).limit(1);

    await auditService.record(tx as unknown as Db, {
      who: actorWho,
      what: 'player.withdraw',
      before: sanitizePlayerRecord(existing) as Record<string, unknown>,
      after: sanitizePlayerRecord(updated) as Record<string, unknown>,
      playerId: updated.id,
    });

    return sanitizePlayerRecord(updated);
  });
}

export function hashPersonalToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

interface CreatePlayerOptions {
  source: 'qr' | 'admin';
  actorWho: string;
  auditAction: string;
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
 * and diacritics (and surrounding/repeated whitespace), and the same age.
 */
export async function findPossibleDuplicates(
  db: Db,
  candidate: { name: string; age: number },
): Promise<string[]> {
  const rows = await db
    .select({ id: players.id })
    .from(players)
    .where(
      and(
        sql`${normalizedNameSql(players.name)} = ${normalizedNameSql(sql`${candidate.name}`)}`,
        eq(players.age, candidate.age),
      ),
    );
  return rows.map((r) => r.id);
}

export interface DuplicatePairPlayer {
  id: string;
  name: string;
  age: number;
  sex: string;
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
export async function listDuplicatePairs(db: Db): Promise<DuplicatePair[]> {
  const rows = await db.execute(sql`
    SELECT
      a.id AS a_id, a.name AS a_name, a.age AS a_age, a.sex AS a_sex, a.status AS a_status,
      a.source AS a_source, a.division_id AS a_division_id, a.created_at AS a_created_at,
      b.id AS b_id, b.name AS b_name, b.age AS b_age, b.sex AS b_sex, b.status AS b_status,
      b.source AS b_source, b.division_id AS b_division_id, b.created_at AS b_created_at
    FROM players a
    JOIN players b
      ON a.age = b.age
     AND ${normalizedNameSql(sql`a.name`)} = ${normalizedNameSql(sql`b.name`)}
     AND (a.created_at, a.id) < (b.created_at, b.id)
    ORDER BY a.name COLLATE "sk_sk_icu" ASC, b.name COLLATE "sk_sk_icu" ASC,
             a.created_at ASC, a.id ASC, b.created_at ASC, b.id ASC
  `);
  type Row = Record<string, unknown>;
  const pick = (r: Row, k: string): DuplicatePairPlayer => ({
    id: r[`${k}_id`] as string,
    name: r[`${k}_name`] as string,
    age: Number(r[`${k}_age`]),
    sex: r[`${k}_sex`] as string,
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
  return await db.transaction(async (tx) => {
    // Check player cap, waitlist, and approval mode (REG-005 AC1, AC2)
    const tournament = await getOrCreateTournament(tx as unknown as Db);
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
        .where(eq(players.status, 'active'));

      currentActiveCount = Number(activePlayersCountRes[0]?.count ?? 0);
    }

    const assignedStatus = resolveInitialPlayerStatus({
      source: options.source,
      approvalMode,
      playerCap,
      waitlistEnabled,
      currentActiveCount,
    });

    // REG-003 AC2: 128-bit random token; only its SHA-256 hash is stored.
    const rawToken = randomBytes(16).toString('hex');
    const personalTokenHash = hashPersonalToken(rawToken);

    // REG-004 AC1: checked in the same transaction as the insert; accepted but flagged.
    // The transaction-scoped advisory lock serialises registrations so that two concurrent
    // identical ones cannot both miss each other; it is released on commit/rollback.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('players.duplicate-check'))`);
    const possibleDuplicates = await findPossibleDuplicates(tx as unknown as Db, { name: input.name, age: input.age });

    const [inserted] = await (tx as unknown as Db).insert(players).values({
      name: input.name.trim(),
      age: input.age,
      sex: input.sex,
      phone: input.phone ?? null,
      email: input.email ?? null,
      status: assignedStatus,
      source: options.source,
      divisionId: null, // REG-006 AC1: new players always enter the shared pool
      personalTokenHash,
      isDuplicate: possibleDuplicates.length > 0,
    }).returning({
      id: players.id,
      name: players.name,
      age: players.age,
      sex: players.sex,
      phone: players.phone,
      email: players.email,
      status: players.status,
      source: players.source,
      divisionId: players.divisionId,
      isDuplicate: players.isDuplicate,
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

    return {
      player: {
        id: inserted.id,
        name: inserted.name,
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
      personalToken: rawToken,
    };
  });
}

export async function registerPlayer(db: Db, input: AddPlayerInput) {
  return createPlayerInPool(db, input, {
    source: 'qr',
    actorWho: 'player.register',
    auditAction: 'player.register',
  });
}

export async function addPlayerByHand(db: Db, input: AddPlayerInput, actorWho = 'admin@tournaments.sk', isPublicRegistration = false) {
  return createPlayerInPool(db, input, {
    source: isPublicRegistration ? 'qr' : 'admin',
    actorWho,
    auditAction: isPublicRegistration ? 'player.register' : 'player.add_admin',
  });
}

export async function editPlayer(db: Db, playerId: string, input: EditPlayerInput, actorWho = 'admin@tournaments.sk') {
  return await db.transaction(async (tx) => {
    const [existing] = await tx.select().from(players).where(eq(players.id, playerId)).limit(1);
    if (!existing) {
      return null;
    }

    const updateData: Record<string, unknown> = {};
    if (input.name !== undefined) updateData.name = input.name;
    if (input.age !== undefined) updateData.age = input.age;
    if (input.sex !== undefined) updateData.sex = input.sex;
    if (input.phone !== undefined) updateData.phone = input.phone;
    if (input.email !== undefined) updateData.email = input.email;
    if (input.status !== undefined) updateData.status = input.status;
    if (input.divisionId !== undefined) {
      updateData.divisionId = input.divisionId;
      updateData.divisionManual = input.divisionId !== null;
    }
    updateData.updatedAt = new Date();

    await tx.update(players).set(updateData).where(eq(players.id, playerId));

    const [updated] = await tx.select().from(players).where(eq(players.id, playerId)).limit(1);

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

export interface ImportPreviewRow {
  rowNumber: number;
  name: string;
  age: number | null;
  sex: string | null;
  status: 'valid' | 'invalid' | 'possible duplicate';
  reason?: string;
}

export interface ImportExecuteResult {
  importedCount: number;
  errors: Array<{ rowNumber: number; reason: string }>;
}

function normalizeName(name: string): string {
  return name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

export async function previewBulkImport(db: Db, content: string): Promise<ImportPreviewRow[]> {
  const lines = content.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0);
  if (lines.length === 0) {
    return [];
  }

  let startIndex = 0;
  const firstLineLower = lines[0].toLowerCase();
  if (firstLineLower.includes('name') || firstLineLower.includes('meno') || firstLineLower.includes('age') || firstLineLower.includes('vek')) {
    startIndex = 1;
  }

  const existingPlayers = await db.select({ name: players.name, age: players.age }).from(players);
  const existingSet = new Set(existingPlayers.map((p) => `${normalizeName(p.name)}_${p.age}`));

  const previewRows: ImportPreviewRow[] = [];

  for (let i = startIndex; i < lines.length; i++) {
    const line = lines[i];
    const rowNumber = i + 1;
    const parts = line.split(/[,;\t]+/).map((p) => p.trim());

    if (parts.length < 3) {
      previewRows.push({
        rowNumber,
        name: parts[0] || '',
        age: parts[1] ? Number(parts[1]) : null,
        sex: parts[2] || null,
        status: 'invalid',
        reason: 'Missing fields (expected name, age, sex)',
      });
      continue;
    }

    const rawName = parts[0];
    const rawAge = parts[1];
    const rawSex = parts[2];

    const nameClean = rawName.replace(/^["']|["']$/g, '').trim();
    if (!nameClean || nameClean.length > 80) {
      previewRows.push({
        rowNumber,
        name: rawName,
        age: Number(rawAge) || null,
        sex: rawSex,
        status: 'invalid',
        reason: 'Invalid name (must be 1–80 characters)',
      });
      continue;
    }

    const ageNum = Number(rawAge);
    if (isNaN(ageNum) || !Number.isInteger(ageNum) || ageNum < 4 || ageNum > 100) {
      previewRows.push({
        rowNumber,
        name: nameClean,
        age: isNaN(ageNum) ? null : ageNum,
        sex: rawSex,
        status: 'invalid',
        reason: 'Invalid age (must be a whole number between 4 and 100)',
      });
      continue;
    }

    const sexClean = rawSex.replace(/^["']|["']$/g, '').trim().toUpperCase();
    if (!sexClean) {
      previewRows.push({
        rowNumber,
        name: nameClean,
        age: ageNum,
        sex: rawSex,
        status: 'invalid',
        reason: 'Invalid sex',
      });
      continue;
    }

    const key = `${normalizeName(nameClean)}_${ageNum}`;
    const isDup = existingSet.has(key);

    previewRows.push({
      rowNumber,
      name: nameClean,
      age: ageNum,
      sex: sexClean,
      status: isDup ? 'possible duplicate' : 'valid',
    });
  }

  return previewRows;
}

export async function executeBulkImport(db: Db, content: string, actorWho = 'admin@tournaments.sk'): Promise<ImportExecuteResult> {
  const preview = await previewBulkImport(db, content);
  let importedCount = 0;
  const errors: Array<{ rowNumber: number; reason: string }> = [];

  await db.transaction(async (tx) => {
    for (const row of preview) {
      if (row.status === 'invalid') {
        errors.push({ rowNumber: row.rowNumber, reason: row.reason || 'Invalid row' });
        continue;
      }

      const rawToken = randomBytes(16).toString('hex');
      const personalTokenHash = createHash('sha256').update(rawToken).digest('hex');

      const [inserted] = await (tx as unknown as Db).insert(players).values({
        name: row.name,
        age: row.age!,
        sex: row.sex!,
        status: 'active',
        source: 'admin',
        personalTokenHash,
        isDuplicate: row.status === 'possible duplicate',
      }).returning();

      await auditService.record(tx as unknown as Db, {
        who: actorWho,
        what: 'player.import',
        before: null,
        after: {
          id: inserted.id,
          name: inserted.name,
          age: inserted.age,
          sex: inserted.sex,
          status: inserted.status,
          source: inserted.source,
          isDuplicate: inserted.isDuplicate,
        },
        playerId: inserted.id,
      });

      importedCount++;
    }
  });

  return { importedCount, errors };
}

export interface GetPlayersQuery {
  status?: string;
  divisionId?: string;
  q?: string;
}

export async function updatePlayersDivision(
  db: Db,
  playerIds: string[],
  targetDivisionId: string | null,
  options: { manual?: boolean } = {}
) {
  if (playerIds.length === 0) return;
  const setFields: { divisionId: string | null; divisionManual?: boolean; updatedAt: Date } = {
    divisionId: targetDivisionId,
    updatedAt: new Date(),
  };
  if (targetDivisionId === null) {
    setFields.divisionManual = false;
  } else if (options.manual !== undefined) {
    setFields.divisionManual = options.manual;
  }
  await db.update(players).set(setFields).where(inArray(players.id, playerIds));
}

export async function getAdminPlayers(db: Db, query: GetPlayersQuery = {}) {
  const conditions: SQL[] = [];

  if (query.status) {
    conditions.push(eq(players.status, query.status as typeof players.$inferSelect.status));
  }

  if (query.divisionId) {
    conditions.push(eq(players.divisionId, query.divisionId));
  }

  if (query.q) {
    conditions.push(searchName(players.name, query.q));
  }

  const whereClause = conditions.length > 0 ? sql`WHERE ${sql.join(conditions, sql` AND `)}` : sql``;

  // Order by name using ICU Slovak collation (`sk_sk_icu`) as per I18N-005 & ADM-003
  const result = await db.execute(sql`
    SELECT id, name, age, sex, phone, email, status, source, division_id as "divisionId", 
           division_manual as "divisionManual",
           personal_token_hash as "personalTokenHash", is_duplicate as "isDuplicate", 
           created_at as "createdAt", updated_at as "updatedAt"
    FROM ${players}
    ${whereClause}
    ORDER BY name COLLATE "sk_sk_icu" ASC
  `);

  return result.rows.map((row: Record<string, unknown>) => ({
    id: String(row.id),
    name: String(row.name),
    age: Number(row.age),
    sex: String(row.sex),
    phone: row.phone ? String(row.phone) : null,
    email: row.email ? String(row.email) : null,
    status: String(row.status),
    source: String(row.source),
    divisionId: row.divisionId ? String(row.divisionId) : null,
    divisionManual: Boolean(row.divisionManual),
    personalTokenHash: String(row.personalTokenHash),
    isDuplicate: Boolean(row.isDuplicate),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }));
}
