import { sql } from 'drizzle-orm';
import { createDb, createPool } from './db.js';

/**
 * Preloaded into the real server (`--import`) by `crash.test.ts`: on SIGUSR2 it fails in a way nobody catches, as a
 * forgotten `await` would. The insert is refused by the real database, so the error is Drizzle's own and holds the name.
 */
const name = process.env.CRASH_TEST_NAME ?? '';

process.on('SIGUSR2', () => {
  if (process.env.CRASH_TEST_KIND === 'exception') {
    throw new TypeError(`${name} is not a function`);
  }
  const db = createDb(createPool(process.env.DATABASE_URL ?? ''));
  void db.execute(sql`insert into no_such_table (name) values (${name})`).then(() => undefined);
});
