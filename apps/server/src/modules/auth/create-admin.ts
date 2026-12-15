import { eq } from 'drizzle-orm';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema.js';
import { user, account } from './schema.js';
import { createLogger } from '../../lib/logger.js';

const logger = createLogger();

export async function createAdminAccount(email: string, password: string, name = 'Admin User', providedDb?: unknown): Promise<void> {
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let pool: pg.Pool | undefined;

  if (providedDb) {
    db = providedDb as ReturnType<typeof drizzle<typeof schema>>;
  } else {
    const connectionString = process.env.DATABASE_URL || 'postgres://tournaments:tournaments@localhost:5432/tournaments';
    pool = new pg.Pool({ connectionString });
    db = drizzle(pool, { schema });
  }

  try {
    const existing = await db.select().from(user).where(eq(user.email, email)).limit(1);
    const now = new Date();
    const userId = `admin-${globalThis.crypto.randomUUID()}`;

    if (existing.length > 0) {
      // Update role & password/account if exists, or insert new credential account
      await db.update(user).set({ role: 'admin', updatedAt: now }).where(eq(user.email, email));
      const targetUser = existing[0];
      const existingAccount = await db.select().from(account).where(eq(account.userId, targetUser.id)).limit(1);
      if (existingAccount.length > 0) {
        await db.update(account).set({ password, updatedAt: now }).where(eq(account.userId, targetUser.id));
      } else {
        await db.insert(account).values({
          id: `acc-${globalThis.crypto.randomUUID()}`,
          accountId: targetUser.id,
          providerId: 'credential',
          userId: targetUser.id,
          password,
          createdAt: now,
          updatedAt: now,
        });
      }
    } else {
      await db.insert(user).values({
        id: userId,
        name,
        email,
        emailVerified: true,
        role: 'admin',
        createdAt: now,
        updatedAt: now,
      });

      await db.insert(account).values({
        id: `acc-${globalThis.crypto.randomUUID()}`,
        accountId: userId,
        providerId: 'credential',
        userId: userId,
        password,
        createdAt: now,
        updatedAt: now,
      });
    }

    logger.info('Admin account created/updated successfully');
  } catch (err) {
    logger.error('Failed to create admin account', { err: String(err) });
    throw err;
  } finally {
    if (pool) {
      await pool.end();
    }
  }
}
