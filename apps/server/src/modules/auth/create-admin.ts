import { eq } from 'drizzle-orm';
import type { Db } from '../../lib/db.js';
import { createLogger } from '../../lib/logger.js';
import { account, session, user, verification } from './schema.js';
import { assertPasswordLength, hashAdminPassword, normalizeEmail, safeDbErrorCode } from './credentials.js';

const logger = createLogger();

/**
 * Operator command (`pnpm --filter server admin:create`): creates an admin, or sets the role and
 * the password of an existing account. Unlike the start-up seed this one changes an existing
 * account on purpose (a reset by the person with shell access). The password is stored hashed
 * with Better Auth's function; nothing about the account is logged (FAC-016).
 */
export async function createAdminAccount(email: string, password: string, name: string | undefined, db: Db): Promise<void> {
  assertPasswordLength(password, 'The password');
  const normalizedEmail = normalizeEmail(email);
  const passwordHash = await hashAdminPassword(password);
  const displayName = name?.trim() || 'Admin User';

  let failureCode: string | undefined;
  try {
    await createInTransaction(db, normalizedEmail, passwordHash, displayName);
  } catch (err) {
    // Never log or rethrow Drizzle's text: it carries the query's values (FAC-016).
    failureCode = safeDbErrorCode(err);
  }
  if (failureCode) {
    logger.error('Failed to create the admin account', { code: failureCode });
    throw new Error(`ADMIN_CREATE_FAILED (${failureCode})`);
  }
  logger.info('Admin account created or updated');
}

async function createInTransaction(db: Db, normalizedEmail: string, passwordHash: string, displayName: string): Promise<void> {
  await db.transaction(async (tx) => {
    const now = new Date();
    const [existing] = await tx
      .insert(user)
      .values({
        id: `admin-${globalThis.crypto.randomUUID()}`,
        name: displayName,
        email: normalizedEmail,
        emailVerified: true,
        role: 'platform_admin',
        approvalStatus: 'approved',
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: user.email,
        set: { role: 'platform_admin', approvalStatus: 'approved', emailVerified: true, updatedAt: now },
      })
      .returning({ id: user.id });

    const [credential] = await tx.select({ id: account.id }).from(account).where(eq(account.userId, existing.id)).limit(1);
    if (credential) {
      await tx.update(account).set({ password: passwordHash, updatedAt: now }).where(eq(account.id, credential.id));
      // A reset by the operator ends every session of that user, in the same transaction.
      await tx.delete(session).where(eq(session.userId, existing.id));
      // Reset tokens already mailed to that user stop working too (their value is the user's id).
      await tx.delete(verification).where(eq(verification.value, existing.id));
    } else {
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
  });
}
