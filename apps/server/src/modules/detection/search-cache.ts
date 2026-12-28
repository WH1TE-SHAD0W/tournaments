import { and, eq, gt, inArray } from 'drizzle-orm';
import type { Db } from '../../lib/db.js';
import type { Logger } from '../../lib/logger.js';
import { REGISTER_PAGE_SIZE, RegisterError, type PlayerRegister, type RegisterQuery } from './register.js';
import { registrySearches } from './schema.js';
import { searchTerms, type StoredSearch } from './search-plan.js';

const DAY_MS = 24 * 60 * 60 * 1000;

type Executor = Pick<Db, 'select' | 'insert' | 'update' | 'delete'>;

/** The answers for a name that are still valid (DET-002 items 2 and 3), by searched text. */
export async function readSearches(db: Executor, name: string, now: Date): Promise<Map<string, StoredSearch>> {
  const terms = searchTerms(name);
  if (terms.length === 0) return new Map();
  const rows = await db
    .select()
    .from(registrySearches)
    .where(and(inArray(registrySearches.word, terms), gt(registrySearches.expiresAt, now)));
  return new Map(rows.map((row) => [row.word, row]));
}

export interface SearchOptions {
  now: Date;
  /** `SSTZ_CACHE_DAYS` (DET-002 item 3). */
  cacheDays: number;
  logger: Pick<Logger, 'warn'>;
}

/**
 * Asks the register once and stores the answer. A failure is thrown and nothing is stored (DET-002 item 3). An answer
 * that does not hold as many people as the register says it found is a changed page, not "nobody" (item 4, DET-005
 * item 2); more than 240 is "too many" and its people are not kept.
 */
export async function searchAndStore(db: Executor, register: PlayerRegister, query: RegisterQuery, options: SearchOptions): Promise<void> {
  const { now, cacheDays, logger } = options;
  const answer = await register.search(query);
  const { foundCount } = answer;
  // Only what the app may keep of a person (DET-009 item 3), whatever else a register gives.
  const people = answer.people.map(({ number, name, birthYear, club, licenceUntil }) => ({ number, name, birthYear, club, licenceUntil }));
  // The request itself was fine, so its line is written here (DET-003 item 8); the register's own layer has the status.
  const formatChanged = () => {
    logger.warn('register request failed', { reason: 'FORMAT_CHANGED', status: null, size: null });
    return new RegisterError('FORMAT_CHANGED');
  };
  const tooMany = foundCount > REGISTER_PAGE_SIZE;
  if (!tooMany && new Set(people.map((p) => p.number)).size !== foundCount) throw formatChanged();

  if (query.menOnly) {
    // The whole answer had at most 240 people, so its men cannot be more: the filter was not applied.
    if (tooMany) throw formatChanged();
    await db
      .update(registrySearches)
      .set({ menNumbers: people.map((p) => p.number) })
      .where(eq(registrySearches.word, query.term));
    return;
  }
  const entry = {
    people: tooMany ? [] : people,
    foundCount,
    menNumbers: null,
    fetchedAt: now,
    expiresAt: new Date(now.getTime() + cacheDays * DAY_MS),
  };
  await db.insert(registrySearches).values({ word: query.term, ...entry }).onConflictDoUpdate({ target: registrySearches.word, set: entry });
}

/**
 * Removes the answers for every word of a name and for the full name: before a check that must not use the cache (DET-001
 * item 4), and when a player is deleted (DET-009 item 6).
 */
export async function forgetSearches(db: Executor, name: string): Promise<void> {
  const terms = searchTerms(name);
  if (terms.length > 0) await db.delete(registrySearches).where(inArray(registrySearches.word, terms));
}
