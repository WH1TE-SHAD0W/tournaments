import { sql, SQL, AnyColumn, SQLWrapper } from 'drizzle-orm';

/**
 * Creates a Drizzle SQL condition for diacritic-insensitive, case-insensitive name search.
 * Uses PostgreSQL `unaccent` and `lower` functions.
 * 
 * Example:
 *   db.select().from(players).where(searchName(players.name, 'kovac'))
 */
export function searchName(column: AnyColumn | SQL | SQLWrapper, searchTerm: string): SQL {
  const normalizedSearch = `%${searchTerm.toLowerCase()}%`;
  return sql`unaccent(lower(${column})) LIKE unaccent(lower(${normalizedSearch}))`;
}
