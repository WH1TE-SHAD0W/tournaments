import { sql } from 'drizzle-orm';

/**
 * For test fixtures: the id of the tournament the test database holds, read in the insert itself.
 * Since #1024 a tournament's id is generated (ADM-002), so a fixture that builds its tournament with
 * `getOrCreateTournament` or `updateTournamentDetails` cannot write a fixed id such as `'current'`.
 */
export const theTournamentId = sql<string>`(select id from tournaments order by id limit 1)`;
