import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import * as schema from '../../db/schema.js';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';

const connectionString = process.env.DATABASE_URL || 'postgres://tournaments:tournaments@localhost:5432/tournaments';
const pool = new pg.Pool({ connectionString });
const dbInstance = drizzle(pool, { schema });

/**
 * Better Auth configuration instance (ADM-001).
 * - Stored in Postgres via Drizzle adapter.
 * - Email and password authentication enabled.
 */
export const auth = betterAuth({
  database: drizzleAdapter(dbInstance, {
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
    requireEmailVerification: false,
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
