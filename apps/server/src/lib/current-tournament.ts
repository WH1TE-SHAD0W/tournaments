import { asc } from 'drizzle-orm';
import type { Db } from './db.js';
import type { DbExecutor } from './events.js';
import { tournaments } from '../modules/tournament/schema.js';

/**
 * Id used when the database holds no tournament yet: it names no row, so reads find nothing and a
 * write that needs a tournament fails its foreign key, as with the old fixed id `current`.
 */
export const NO_TOURNAMENT_ID = '';

/**
 * The id of the tournament the services act on until they take one per request (#1025 to #1028).
 * The id is generated (ADM-002 item 4, ADM-013 item 1), so it is read, never assumed; with several
 * tournaments the oldest-sorted id is used. Returns `NO_TOURNAMENT_ID` when there is none.
 */
export async function currentTournamentId(db: DbExecutor): Promise<string> {
  const [row] = await (db as Db).select({ id: tournaments.id }).from(tournaments).orderBy(asc(tournaments.id)).limit(1);
  return row?.id ?? NO_TOURNAMENT_ID;
}

/** Characters of a generated tournament id (ADM-002 item 4). */
const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** A new tournament id: 10 random characters from `a`–`z` and `0`–`9`, without bias (ADM-002 item 4). */
export function generateTournamentId(): string {
  let id = '';
  while (id.length < 10) {
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
    for (const b of bytes) {
      if (b < 252 && id.length < 10) id += ID_ALPHABET[b % 36];
    }
  }
  return id;
}
