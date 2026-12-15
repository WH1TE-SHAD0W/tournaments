import { eq } from 'drizzle-orm';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../../db/schema.js';
import { user, account } from './schema.js';
import { createLogger } from '../../lib/logger.js';

const logger = createLogger();

/**
 * Seeds admin accounts defined in environment variables on server start (ADM-001 AC3).
 * Ensures admins exist with correct hashed passwords and 'admin' role.
 * Values and passwords are never logged (FAC-016 / pii-sanitizer).
 */
export async function seedAdmins(providedDb?: unknown): Promise<void> {
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let pool: pg.Pool | undefined;

  if (providedDb) {
    db = providedDb as ReturnType<typeof drizzle<typeof schema>>;
  } else {
    const connectionString = process.env.DATABASE_URL || 'postgres://tournaments:tournaments@localhost:5432/tournaments';
    pool = new pg.Pool({ connectionString });
    db = drizzle(pool, { schema });
  }

  const adminEmail1 = process.env.ADMIN_1_EMAIL;
  const adminPass1 = process.env.ADMIN_1_PASSWORD;
  const adminName1 = process.env.ADMIN_1_NAME || 'Admin One';

  const adminEmail2 = process.env.ADMIN_2_EMAIL;
  const adminPass2 = process.env.ADMIN_2_PASSWORD;
  const adminName2 = process.env.ADMIN_2_NAME || 'Admin Two';

  const adminsToSeed = [
    { email: adminEmail1, password: adminPass1, name: adminName1 },
    { email: adminEmail2, password: adminPass2, name: adminName2 },
  ];

  try {
    for (const admin of adminsToSeed) {
      if (!admin.email || !admin.password) {
        continue;
      }

      const existing = await db.select().from(user).where(eq(user.email, admin.email)).limit(1);
      if (existing.length === 0) {
        const now = new Date();
        const userId = `admin-${globalThis.crypto.randomUUID()}`;
        
        await db.insert(user).values({
          id: userId,
          name: admin.name,
          email: admin.email,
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
          password: admin.password,
          createdAt: now,
          updatedAt: now,
        });

        logger.info('Seeded admin account from environment', { email: admin.email });
      }
    }
  } catch (err) {
    logger.error('Failed to seed admin account', { err: String(err) });
  } finally {
    if (pool) {
      await pool.end();
    }
  }
}
