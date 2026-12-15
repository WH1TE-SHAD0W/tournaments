import { type Db } from '../../lib/db.js';
import { players } from './schema.js';
import { eq, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { searchName } from '../../lib/search.js';
import { createHash, randomBytes } from 'node:crypto';
import { auditService } from '../audit/service.js';
import { type AddPlayerInput } from './validation.js';

export async function addPlayerByHand(db: Db, input: AddPlayerInput, actorWho = 'admin@tournaments.sk') {
  return await db.transaction(async (tx) => {
    const rawToken = randomBytes(16).toString('hex');
    const personalTokenHash = createHash('sha256').update(rawToken).digest('hex');

    const [inserted] = await (tx as unknown as Db).insert(players).values({
      name: input.name,
      age: input.age,
      sex: input.sex,
      phone: input.phone ?? null,
      email: input.email ?? null,
      status: 'active',
      source: 'admin',
      personalTokenHash,
      isDuplicate: false,
    }).returning({
      id: players.id,
      name: players.name,
      age: players.age,
      sex: players.sex,
      phone: players.phone,
      email: players.email,
      status: players.status,
      source: players.source,
      divisionId: players.divisionId,
      isDuplicate: players.isDuplicate,
      createdAt: players.createdAt,
      updatedAt: players.updatedAt,
    });

    await auditService.record(tx as unknown as Db, {
      who: actorWho,
      what: 'player.add_admin',
      before: null,
      after: inserted as unknown as Record<string, unknown>,
      playerId: inserted.id,
    });

    return {
      player: {
        id: inserted.id,
        name: inserted.name,
        age: inserted.age,
        sex: inserted.sex,
        phone: inserted.phone,
        email: inserted.email,
        status: inserted.status,
        source: inserted.source,
        divisionId: inserted.divisionId,
        isDuplicate: inserted.isDuplicate,
        createdAt: inserted.createdAt,
        updatedAt: inserted.updatedAt,
      },
      personalToken: rawToken,
    };
  });
}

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
