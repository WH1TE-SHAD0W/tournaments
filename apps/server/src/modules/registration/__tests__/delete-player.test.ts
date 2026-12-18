import { theTournamentId } from '../../../lib/test-tournament.js';
import { describe, it, expect } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { getOrCreateTournament } from '../../tournament/service.js';
import { divisions } from '../../divisions/schema.js';
import { groups, groupMemberships } from '../../divisions/group-schema.js';
import { matches, games } from '../../scoring/schema.js';
import { tables } from '../../tables/schema.js';
import { auditEntries } from '../../audit/schema.js';
import { auditService } from '../../audit/service.js';
import { idempotencyRequests } from '../../idempotency/schema.js';
import { createIdempotencyService, openStoredReply } from '../../idempotency/service.js';
import { exportMatchesCsv } from '../../admin/service.js';
import { getPublicStandings } from '../../public/standings.js';
import { players } from '../schema.js';
import { addPlayerByHand, editPlayer, findPlayerByPersonalToken, hashPersonalToken } from '../service.js';
import { ANONYMISED_PLAYER_NAME, deletePlayerData, playerVersion } from '../delete.js';

type TestDb = Awaited<ReturnType<typeof createTestDatabase>>['db'];

const NAME = 'Zuzana Balážová';
const PHONE = '+421 900 123 456';
const EMAIL = 'zuzana.balazova@example.test';

/** Every row of every table in the public schema, as text, that contains the needle. */
async function rowsContaining(db: TestDb, needle: string): Promise<string[]> {
  const res = await db.execute(sql`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`);
  const hits: string[] = [];
  for (const { table_name } of res.rows as { table_name: string }[]) {
    const found = await db.execute(sql`select count(*)::int as n from ${sql.identifier(table_name)} as r where strpos(r::text, ${needle}) > 0`);
    const n = (found.rows[0] as { n: number }).n;
    if (n > 0) hits.push(`${table_name}:${n}`);
  }
  return hits;
}

async function versionOf(db: TestDb, id: string): Promise<string> {
  const [p] = await db.select().from(players).where(eq(players.id, id));
  return playerVersion(p.updatedAt);
}

/** A locked group of four with finished matches, a queued one, audit entries about everyone and a stored reply. */
async function seed(db: TestDb) {
  await getOrCreateTournament(db);
  const [division] = await db.select().from(divisions).limit(1);
  await db.insert(tables).values({ id: 't1', tournamentId: theTournamentId, label: '1' });
  const zuzana = await addPlayerByHand(db, { name: NAME, age: 15, sex: 'F', phone: PHONE, email: EMAIL, parentConsent: true });
  const maria = await addPlayerByHand(db, { name: 'Mária Kováčová', age: 16, sex: 'F', phone: '+421 900 765 432', email: 'maria.kovacova@example.test' });
  const lucia = await addPlayerByHand(db, { name: 'Lucia Szabová', age: 17, sex: 'F' });
  const katarina = await addPlayerByHand(db, { name: 'Katarína Molnárová', age: 15, sex: 'F', parentConsent: true });
  await editPlayer(db, zuzana.player.id, { phone: '+421 900 123 457' });
  await editPlayer(db, zuzana.player.id, { phone: PHONE });
  const ids = [zuzana, maria, lucia, katarina].map((p) => p.player.id);
  await db.update(players).set({ divisionId: division.id }).where(sql`${players.id} in ${ids}`);
  await db.insert(groups).values({ id: 'g1', divisionId: division.id, name: 'A', locked: true });
  for (const [i, playerId] of ids.entries()) {
    await db.insert(groupMemberships).values({ id: `g1-m${i}`, groupId: 'g1', playerId, position: i + 1 });
  }
  const [z, m, l, k] = ids;
  await db.insert(matches).values([
    { id: 'm1', divisionId: division.id, groupId: 'g1', round: 1, playerAId: z, playerBId: m, status: 'completed', winnerId: z, tableId: 't1' },
    { id: 'm2', divisionId: division.id, groupId: 'g1', round: 1, playerAId: l, playerBId: k, status: 'completed', winnerId: k, tableId: 't1' },
    { id: 'm3', divisionId: division.id, groupId: 'g1', round: 2, playerAId: z, playerBId: l, status: 'scheduled', tableId: 't1', queuePosition: 1 },
  ]);
  await db.insert(games).values([
    { id: 'm1-1', matchId: 'm1', index: 1, pointsA: 11, pointsB: 7 },
    { id: 'm1-2', matchId: 'm1', index: 2, pointsA: 11, pointsB: 9 },
    { id: 'm2-1', matchId: 'm2', index: 1, pointsA: 5, pointsB: 11 },
    { id: 'm2-2', matchId: 'm2', index: 2, pointsA: 8, pointsB: 11 },
  ]);
  // An entry about several players (not about her alone): only her part is anonymised.
  await auditService.record(db, {
    who: 'admin@example.test',
    what: 'division.move_players',
    after: { moved: [{ id: z, name: NAME, age: 15 }, { id: m, name: 'Mária Kováčová', age: 16 }] },
  });
  const service = createIdempotencyService(db);
  await service.checkAndStore('req-hers', 'POST /api/x', async () => ({ status: 201, body: { player: { id: z, name: NAME, email: EMAIL } } }));
  await service.checkAndStore('req-other', 'POST /api/x', async () => ({ status: 201, body: { player: { id: m, name: 'Mária Kováčová' } } }));
  return { division, zuzana, maria, lucia, katarina, ids };
}

describe('PRV-004: deleting a player\'s data', () => {
  it('PRV-004 AC1: nothing of hers remains in any table; her results stay under a placeholder; other players are untouched', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { division, zuzana, maria } = await seed(db);
      const tokenHash = hashPersonalToken(zuzana.personalToken);
      // Present before: the search finds her data.
      expect(await rowsContaining(db, NAME)).not.toEqual([]);
      expect(await rowsContaining(db, tokenHash)).not.toEqual([]);
      const othersBefore = await db.select().from(players).where(sql`${players.id} <> ${zuzana.player.id}`).orderBy(players.id);
      const matchesBefore = await db.select().from(matches).orderBy(matches.id);
      const gamesBefore = await db.select().from(games).orderBy(games.id);
      const standingsBefore = await getPublicStandings(db, { divisionId: division.id });

      const result = await deletePlayerData(db, zuzana.player.id, await versionOf(db, zuzana.player.id));
      expect(result.mode).toBe('anonymised');
      expect(result.anonymisedAuditEntries).toBeGreaterThanOrEqual(4);

      // No name, phone, email, personal token or its hash anywhere, in any column of any table.
      for (const needle of [NAME, 'Balážová', PHONE, EMAIL, '+421 900 123 457', tokenHash, zuzana.personalToken]) {
        expect(await rowsContaining(db, needle), needle).toEqual([]);
      }
      // Her record: placeholder name, no age, sex, phone, email; the personal link no longer resolves.
      const [record] = await db.select().from(players).where(eq(players.id, zuzana.player.id));
      expect(record).toMatchObject({ name: ANONYMISED_PLAYER_NAME, age: null, sex: null, phone: null, email: null, isDuplicate: false });
      expect(await findPlayerByPersonalToken(db, zuzana.personalToken)).toBeFalsy();

      // Results stay consistent: matches, games and standings unchanged apart from the name.
      expect(await db.select().from(matches).orderBy(matches.id)).toEqual(matchesBefore);
      expect(await db.select().from(games).orderBy(games.id)).toEqual(gamesBefore);
      const standingsAfter = await getPublicStandings(db, { divisionId: division.id });
      const rowsOf = (s: typeof standingsAfter) => JSON.parse(JSON.stringify(s)).divisions[0].groups[0].standings as Array<Record<string, unknown>>;
      const strip = (rows: Array<Record<string, unknown>>) =>
        rows.map(({ name: _n, ...rest }) => rest).sort((a, b) => String(a.playerId).localeCompare(String(b.playerId)));
      expect(strip(rowsOf(standingsAfter))).toEqual(strip(rowsOf(standingsBefore)));
      expect(JSON.stringify(standingsAfter)).toContain(ANONYMISED_PLAYER_NAME);
      // Exports show the placeholder.
      const csv = await exportMatchesCsv(db);
      expect(csv).toContain(ANONYMISED_PLAYER_NAME);
      expect(csv).toContain('Mária Kováčová');

      // Other players untouched (records, their audit data, their stored replies).
      expect(await db.select().from(players).where(sql`${players.id} <> ${zuzana.player.id}`).orderBy(players.id)).toEqual(othersBefore);
      const [bulk] = await db.select().from(auditEntries).where(eq(auditEntries.what, 'division.move_players'));
      expect(bulk.after).toEqual({
        moved: [
          { id: zuzana.player.id, name: ANONYMISED_PLAYER_NAME, age: null },
          { id: maria.player.id, name: 'Mária Kováčová', age: 16 },
        ],
      });
      const [hers] = await db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, 'req-hers'));
      expect(await openStoredReply(db, hers, 'POST /api/x')).toMatchObject({ kind: 'reply', body: { cleared: true } });
      const [other] = await db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, 'req-other'));
      expect(await openStoredReply(db, other, 'POST /api/x')).toMatchObject({ kind: 'reply', body: { player: { name: 'Mária Kováčová' } } });
      // Entries about her keep who, what and when, with the marker in place of her data.
      const about = await db.select().from(auditEntries).where(eq(auditEntries.playerId, zuzana.player.id));
      for (const e of about.filter((x) => x.what !== 'player.delete')) {
        expect(e.after).toEqual({ anonymised: true });
      }
    } finally {
      await cleanup();
    }
  });

  it('PRV-004 AC1: a pool player with no place, match or placing is removed with the record and its link; no audit entry links to the id', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const jozef = await addPlayerByHand(db, { name: 'Jozef Horváth', age: 40, sex: 'M', email: 'jozef.horvath@example.test' });
      const peter = await addPlayerByHand(db, { name: 'Peter Novák', age: 41, sex: 'M' });
      const result = await deletePlayerData(db, jozef.player.id, await versionOf(db, jozef.player.id));
      expect(result.mode).toBe('removed');
      expect(await db.select().from(players).where(eq(players.id, jozef.player.id))).toHaveLength(0);
      for (const needle of ['Jozef Horváth', 'jozef.horvath@example.test', jozef.player.id, hashPersonalToken(jozef.personalToken)]) {
        expect(await rowsContaining(db, needle), needle).toEqual([]);
      }
      expect(await db.select().from(players).where(eq(players.id, peter.player.id))).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('PRV-004 AC1: duplicate flags of look-alike records are recomputed once she is deleted', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const a = await addPlayerByHand(db, { name: 'Martin Tóth', age: 30, sex: 'M' });
      const b = await addPlayerByHand(db, { name: 'martin toth', age: 30, sex: 'M' });
      await db.update(players).set({ isDuplicate: true }).where(eq(players.id, a.player.id));
      await deletePlayerData(db, b.player.id, await versionOf(db, b.player.id));
      const [left] = await db.select().from(players).where(eq(players.id, a.player.id));
      expect(left.isDuplicate).toBe(false);
    } finally {
      await cleanup();
    }
  });

  it('PRV-004 AC3: the action writes one audit entry that names no personal data', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { zuzana } = await seed(db);
      await deletePlayerData(db, zuzana.player.id, await versionOf(db, zuzana.player.id), 'admin@example.test');
      const entries = await db.select().from(auditEntries).where(eq(auditEntries.what, 'player.delete'));
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({ who: 'admin@example.test', before: null, after: { mode: 'anonymised' } });
      expect(Object.keys(entries[0].after as object).sort()).toEqual(['anonymisedAuditEntries', 'mode']);
      expect(JSON.stringify(entries[0])).not.toMatch(/Zuzana|Baláž|zuzana\.balazova|\+421/);

      // A removed record: the entry does not even keep its id.
      const jan = await addPlayerByHand(db, { name: 'Ján Varga', age: 50, sex: 'M' });
      await deletePlayerData(db, jan.player.id, await versionOf(db, jan.player.id));
      const removed = (await db.select().from(auditEntries).where(eq(auditEntries.what, 'player.delete'))).find((e) => e.playerId === null);
      expect(removed).toBeDefined();
      expect(JSON.stringify(removed)).not.toContain(jan.player.id);
      expect(JSON.stringify(removed)).not.toMatch(/Varga/);
    } finally {
      await cleanup();
    }
  });

  it('PRV-004 AC1: a stale version or a second delete is refused and changes nothing', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const { zuzana } = await seed(db);
      const seen = await versionOf(db, zuzana.player.id);
      await new Promise((r) => setTimeout(r, 5));
      await editPlayer(db, zuzana.player.id, { phone: PHONE });
      const auditsBefore = (await db.select().from(auditEntries)).length;
      await expect(deletePlayerData(db, zuzana.player.id, seen)).rejects.toMatchObject({ status: 409, code: 'STALE_VERSION' });
      expect((await db.select().from(auditEntries)).length).toBe(auditsBefore);
      expect(await rowsContaining(db, NAME)).not.toEqual([]);

      const current = await versionOf(db, zuzana.player.id);
      await deletePlayerData(db, zuzana.player.id, current);
      const again = await versionOf(db, zuzana.player.id);
      await expect(deletePlayerData(db, zuzana.player.id, again)).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
      await expect(deletePlayerData(db, '00000000-0000-4000-8000-000000000000', again)).rejects.toMatchObject({ status: 404 });
      expect((await db.select().from(auditEntries).where(eq(auditEntries.what, 'player.delete')))).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('PRV-004 AC1 & PLT-001: POST /api/admin/players/:id/delete needs an admin, validates input, answers once per request id with no personal data', async () => {
    const oldDbUrl = process.env.DATABASE_URL;
    const { db, connectionString, cleanup } = await createTestDatabase();
    try {
      process.env.DATABASE_URL = connectionString;
      const { zuzana } = await seed(db);
      const auth = createAuth(db);
      await auth.api.signUpEmail({ body: { email: 'admin@example.test', password: 'Password123!', name: 'Admin User' }, asResponse: false });
      await db.update(user).set({ role: 'platform_admin', emailVerified: true }).where(eq(user.email, 'admin@example.test'));
      const signIn = await auth.api.signInEmail({ body: { email: 'admin@example.test', password: 'Password123!' }, asResponse: true });
      const cookie = signIn.headers.get('set-cookie') || '';
      const app = createApp({ db });
      const post = (id: string, playerId: string, body: unknown, withCookie = true) =>
        app.request(`/api/admin/players/${playerId}/delete`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Request-Id': id, ...(withCookie ? { Cookie: cookie } : {}) },
          body: JSON.stringify(body),
        });
      const version = await versionOf(db, zuzana.player.id);

      expect((await post('req-d0', zuzana.player.id, { version }, false)).status).toBe(401);
      expect((await post('req-d1', 'not-a-uuid', { version })).status).toBe(400);
      expect((await post('req-d2', zuzana.player.id, { version: 'yesterday' })).status).toBe(400);
      expect((await post('req-d3', zuzana.player.id, { version, extra: 1 })).status).toBe(400);
      expect((await post('req-d4', zuzana.player.id, { version: '2026-12-01T10:00:00.000Z' })).status).toBe(409);
      expect((await post('req-d5', '00000000-0000-4000-8000-000000000000', { version })).status).toBe(404);

      const ok = await post('req-d6', zuzana.player.id, { version });
      expect(ok.status).toBe(200);
      const text = await ok.text();
      expect(Object.keys(JSON.parse(text)).sort()).toEqual(['anonymisedAuditEntries', 'mode']);
      expect(text).not.toMatch(/Zuzana|Baláž|example\.test/);
      const replay = await post('req-d6', zuzana.player.id, { version });
      expect(replay.headers.get('X-Idempotent-Replay')).toBe('true');
      expect(await replay.text()).toBe(text);
      expect(await db.select().from(auditEntries).where(eq(auditEntries.what, 'player.delete'))).toHaveLength(1);
      // A new request id for the same player: already deleted.
      expect((await post('req-d7', zuzana.player.id, { version: await versionOf(db, zuzana.player.id) })).status).toBe(404);
    } finally {
      if (oldDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = oldDbUrl;
      await cleanup();
    }
  });
});
