import { type Db } from '../../lib/db.js';
import { players } from './schema.js';
import { eq, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

export interface GetPlayersQuery {
  status?: string;
  divisionId?: string;
}

export async function getAdminPlayers(query: GetPlayersQuery = {}) {
  const conditions: SQL[] = [];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
  if (query.status) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    conditions.push(eq(players.status, query.status as any));
  }

  if (query.divisionId) {
    conditions.push(eq(players.divisionId, query.divisionId));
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

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return result.rows.map((row: any) => ({
    id: row.id,
    name: row.name,
    age: Number(row.age),
    sex: row.sex,
    phone: row.phone,
    email: row.email,
    status: row.status,
    source: row.source,
    divisionId: row.divisionId,
    personalTokenHash: row.personalTokenHash,
    isDuplicate: Boolean(row.isDuplicate),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }));
}
