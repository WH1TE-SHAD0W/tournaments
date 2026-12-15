import { type Db } from '../../lib/db.js';
import { players } from './schema.js';
import { eq, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { searchName } from '../../lib/search.js';

export interface GetPlayersQuery {
  status?: string;
  divisionId?: string;
  q?: string;
}

export async function getAdminPlayers(db: Db, query: GetPlayersQuery = {}) {
  const conditions: SQL[] = [];

  if (query.status) {
    conditions.push(eq(players.status, query.status as typeof players.$inferSelect.status));
  }

  if (query.divisionId) {
    conditions.push(eq(players.divisionId, query.divisionId));
  }

  if (query.q) {
    conditions.push(searchName(players.name, query.q));
  }

  const whereClause = conditions.length > 0 ? sql`WHERE ${sql.join(conditions, sql` AND `)}` : sql``;

  // Order by name using ICU Slovak collation (`sk_sk_icu`) as per I18N-005 & ADM-003
  const result = await db.execute(sql`
    SELECT id, name, age, sex, phone, email, status, source, division_id as "divisionId", 
           personal_token_hash as "personalTokenHash", is_duplicate as "isDuplicate", 
           created_at as "createdAt", updated_at as "updatedAt"
    FROM ${players}
    ${whereClause}
    ORDER BY name COLLATE "sk_sk_icu" ASC
  `);

  return result.rows.map((row: Record<string, unknown>) => ({
    id: String(row.id),
    name: String(row.name),
    age: Number(row.age),
    sex: String(row.sex),
    phone: row.phone ? String(row.phone) : null,
    email: row.email ? String(row.email) : null,
    status: String(row.status),
    source: String(row.source),
    divisionId: row.divisionId ? String(row.divisionId) : null,
    personalTokenHash: String(row.personalTokenHash),
    isDuplicate: Boolean(row.isDuplicate),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }));
}
