import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import * as schema from '../../db/schema.js';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { sendVerificationEmailSlovak, sendPasswordResetSlovak } from '../../lib/mailer.js';

const connectionString = process.env.DATABASE_URL || 'postgres://tournaments:tournaments@localhost:5432/tournaments';
const pool = new pg.Pool({ connectionString });
const dbInstance = drizzle(pool, { schema });

export function createAuth(
  customDb: NodePgDatabase<Record<string, unknown>> | NodePgDatabase<typeof schema> = dbInstance,
) {
  return betterAuth({
    database: drizzleAdapter(customDb as Parameters<typeof drizzleAdapter>[0], {
      provider: 'pg',
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
      },
    }),
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      async sendResetPassword({ user, url }) {
        await sendPasswordResetSlovak(user.email, url);
      },
    },
    emailVerification: {
      async sendVerificationEmail({ user, url }) {
        await sendVerificationEmailSlovak(user.email, url);
      },
      expiresIn: 86400, // 24 hours link expiration
    },
    user: {
      additionalFields: {
        role: {
          type: 'string',
          required: true,
          defaultValue: 'admin',
          input: false,
        },
      },
    },
  });
}

/**
 * Better Auth configuration instance (ADM-001).
 * - Stored in Postgres via Drizzle adapter.
 * - Email and password authentication enabled.
 */
export const auth = createAuth(dbInstance);
