import { asc, sql, type SQL } from 'drizzle-orm';
import { divisions } from './schema.js';

/**
 * `compareDivisions` as a query's ORDER BY (DIV-015 item 8, DIV-001 item 9), for lists the database pages or orders:
 * the normal pool first (the enum's order), then lower age, sex rule and name; the id keeps equal names apart.
 */
export function divisionOrder(): SQL[] {
  return [
    asc(divisions.pool),
    asc(divisions.minAge),
    sql`CASE ${divisions.sexRule} WHEN 'any' THEN 0 WHEN 'male' THEN 1 ELSE 2 END`,
    sql`${divisions.name} COLLATE "sk_sk_icu" ASC`,
    asc(divisions.id),
  ];
}
