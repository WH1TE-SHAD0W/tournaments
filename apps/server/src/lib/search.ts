import { sql, SQL } from 'drizzle-orm';

/**
 * Creates a Drizzle SQL condition for diacritic-insensitive, case-insensitive name search.
 * Uses PostgreSQL `unaccent` and `lower` functions.
 * 
 * Example:
 *   db.select().from(players).where(searchName(players.name, 'kovac'))
 */
export function searchName(column: any, searchTerm: string): SQL {
  const normalizedSearch = `%${searchTerm.toLowerCase()}%`;
  return sql`unaccent(lower(${column})) LIKE unaccent(lower(${normalizedSearch}))`;
}
