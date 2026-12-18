import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Db } from '../../lib/db.js';
import { createLogger } from '../../lib/logger.js';
import { account, session, user } from './schema.js';
import { tournaments } from '../tournament/schema.js';
import {
  HASHED_PASSWORD_SQL_PATTERN,
  assertPasswordLength,
  hashAdminPassword,
  normalizeEmail,
  safeDbErrorCode,
} from './credentials.js';

const logger = createLogger();

interface AdminSeed {
  slot: 1 | 2;
  email: string;
  password: string;
  name: string;
}

/**
 * Reads ADMIN_1_* and ADMIN_2_* (ADM-001 AC3). An empty value counts as not set; a half-filled
 * pair or a short password throws with the variable's name, never its value (FAC-016).
 */
export function readAdminSeeds(env: NodeJS.ProcessEnv = process.env): AdminSeed[] {
  const seeds: AdminSeed[] = [];
  for (const slot of [1, 2] as const) {
    const email = env[`ADMIN_${slot}_EMAIL`]?.trim();
    const password = env[`ADMIN_${slot}_PASSWORD`];
    const name = env[`ADMIN_${slot}_NAME`]?.trim() || (slot === 1 ? 'Admin One' : 'Admin Two');
    if (!email && !password) {
      continue;
    }
    if (!email) {
      throw new Error(`ADMIN_${slot}_EMAIL must be set together with ADMIN_${slot}_PASSWORD`);
    }
    if (!password) {
      throw new Error(`ADMIN_${slot}_PASSWORD must be set together with ADMIN_${slot}_EMAIL`);
    }
    assertPasswordLength(password, `ADMIN_${slot}_PASSWORD`);
    seeds.push({ slot, email: normalizeEmail(email), password, name });
  }
  return seeds;
}

/**
 * Creates the admin accounts from the environment that do not exist yet (ADM-001 AC3).
 * - Password hashed with Better Auth's own function; the account counts as verified.
 * - An existing account keeps its name and password but becomes an approved platform admin
 *   (ADM-001 item 3, ADM-010 item 6), e.g. an organiser whose email the owner lists later.
 * - An existing account that never verified its email did not prove it owns the mailbox (someone
 *   may have signed up with that address first): it gets the `.env` password, counts as verified,
 *   and its sessions end, so only the holder of the `.env` password gets the platform admin role.
 * - Two instances starting at once: the unique email index decides. The loser's insert waits for
 *   the winner's transaction and then does nothing, so each account is created once. No lock is
 *   taken before a read, because nothing is read first.
 * - Nothing about the accounts is logged, the email address included (FAC-016).
 * - Credential accounts that an older version stored with an unhashed password are hashed in
 *   place (the stored value was meant to be that password), so no readable password stays.
 */
export async function seedAdmins(db: Db, env: NodeJS.ProcessEnv = process.env): Promise<{ created: number; rehashed: number }> {
  const seeds = readAdminSeeds(env);
  let failureCode: string | undefined;
  try {
    return await seedAdminsUnsafe(db, seeds);
  } catch (err) {
    // Never log or rethrow Drizzle's text: it carries the query's values (FAC-016).
    failureCode = safeDbErrorCode(err);
  }
  logger.error('Failed to create the admin accounts', { code: failureCode });
  throw new Error(`ADMIN_SEED_FAILED (${failureCode})`);
}

async function seedAdminsUnsafe(db: Db, seeds: AdminSeed[]): Promise<{ created: number; rehashed: number }> {
  let created = 0;

  for (const seed of seeds) {
    const passwordHash = await hashAdminPassword(seed.password);
    const didCreate = await db.transaction(async (tx) => {
      const now = new Date();
      const userId = `admin-${globalThis.crypto.randomUUID()}`;
      const inserted = await tx
        .insert(user)
        .values({
          id: userId,
          name: seed.name,
          email: seed.email,
          emailVerified: true,
          role: 'platform_admin',
          approvalStatus: 'approved',
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing({ target: user.email })
        .returning({ id: user.id });
      if (inserted.length === 0) {
        await promoteExisting(tx as unknown as Db, seed.email, passwordHash, now);
        return false;
      }
      await tx.insert(account).values({
        id: `acc-${globalThis.crypto.randomUUID()}`,
        accountId: userId,
        providerId: 'credential',
        userId,
        password: passwordHash,
        createdAt: now,
        updatedAt: now,
      });
      return true;
    });
    if (didCreate) {
      created += 1;
    }
  }

  const rehashed = await rehashUnhashedPasswords(db);
  const claimed = seeds.length > 0 ? await claimUnownedTournaments(db, seeds[0].email) : 0;
  logger.info('Admin accounts checked at start', { created, rehashed, claimed });
  return { created, rehashed };
}

/**
 * ADM-013 item 2: the first account listed in the `.env` owns every tournament without an owner
 * (the one the migration moved from `current`; the migration cannot read the `.env`). Runs at every
 * start and changes only tournaments whose owner is still empty. Returns how many it claimed.
 */
async function claimUnownedTournaments(db: Db, firstEmail: string): Promise<number> {
  const [owner] = await db.select({ id: user.id }).from(user).where(eq(user.email, normalizeEmail(firstEmail))).limit(1);
  if (!owner) return 0;
  const claimed = await db
    .update(tournaments)
    .set({ ownerId: owner.id })
    .where(isNull(tournaments.ownerId))
    .returning({ id: tournaments.id });
  return claimed.length;
}

async function promoteExisting(tx: Db, email: string, passwordHash: string, now: Date): Promise<void> {
  const [existing] = await tx
    .update(user)
    .set({ role: 'platform_admin', approvalStatus: 'approved', updatedAt: now })
    .where(eq(user.email, email))
    .returning({ id: user.id, emailVerified: user.emailVerified });
  if (!existing || existing.emailVerified) return;
  await tx.update(user).set({ emailVerified: true }).where(eq(user.id, existing.id));
  await tx.delete(session).where(eq(session.userId, existing.id));
  const updated = await tx
    .update(account)
    .set({ password: passwordHash, updatedAt: now })
    .where(and(eq(account.userId, existing.id), eq(account.providerId, 'credential')))
    .returning({ id: account.id });
  if (updated.length === 0) {
    await tx.insert(account).values({
      id: `acc-${globalThis.crypto.randomUUID()}`,
      accountId: existing.id,
      providerId: 'credential',
      userId: existing.id,
      password: passwordHash,
      createdAt: now,
      updatedAt: now,
    });
  }
}

async function rehashUnhashedPasswords(db: Db): Promise<number> {
  const unhashed = await db
    .select({ id: account.id, password: account.password })
    .from(account)
    .where(
      and(
        eq(account.providerId, 'credential'),
        sql`${account.password} is not null and ${account.password} !~ ${HASHED_PASSWORD_SQL_PATTERN}`,
      ),
    );
  let count = 0;
  for (const row of unhashed) {
    if (!row.password) {
      continue;
    }
    // Conditional on the stored value still being the readable one, so a concurrent start does not hash twice.
    const updated = await db
      .update(account)
      .set({ password: await hashAdminPassword(row.password), updatedAt: new Date() })
      .where(and(eq(account.id, row.id), eq(account.password, row.password)))
      .returning({ id: account.id });
    count += updated.length;
  }
  return count;
}
