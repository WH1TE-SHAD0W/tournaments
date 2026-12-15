import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './apps/server/src/db/schema.ts',
  out: './apps/server/migrations',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? '',
  },
});
