/**
 * The one message for a missing DATABASE_URL. It names the variable and the command for the local
 * database, and never a value (#730).
 */
export const DATABASE_URL_MISSING_MESSAGE =
  'DATABASE_URL is not set. Set it as described in docs/development.md, and start the local database with pnpm db:up.';

/**
 * Returns the connection string from the environment. There is no default database: without the
 * variable, a script or test would silently use whatever Postgres answers on port 5432 (#730).
 *
 * This file has no imports, so the Playwright config can load it too.
 */
export function requireDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const value = env.DATABASE_URL?.trim();
  if (!value) {
    throw new Error(DATABASE_URL_MISSING_MESSAGE);
  }
  return value;
}
