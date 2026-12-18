import { describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { createPublicRoutes } from '../../public/routes.js';
import { expectPublicResponse } from '../../public/__tests__/public-fields.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../../divisions/schema.js';
import { tables } from '../../tables/schema.js';
import { players } from '../../registration/schema.js';
import { matches } from '../../scoring/schema.js';
import { startMatch } from '../../scoring/start-match.js';
import { takeOverMatch } from '../../scoring/takeover.js';
import { publicTablesSchema, type PublicTables } from '../../public/schemas.js';
import { SNAPSHOT_KEEP_MS } from '../snapshot.js';
import { publicTableSnapshotSchema, type PublicTableSnapshot } from '../snapshot-schema.js';

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];

const A = '00000000-0000-4000-8000-0000000000a1';
const B = '00000000-0000-4000-8000-0000000000b1';
const C = '00000000-0000-4000-8000-0000000000c1';
const D = '00000000-0000-4000-8000-0000000000d1';
const M1 = '00000000-0000-4000-8000-0000000000e1';
const M2 = '00000000-0000-4000-8000-0000000000e2';

function appFor(db: Db) {
  const app = new Hono().route('/api/public', createPublicRoutes(db));
  registerErrorHandlers(app);
  return app;
}

/** A called match at the head of table 1 and a queued one behind it (synthetic names, docs/05-slovak.md). */
async function seed(db: Db) {
  await db.insert(tournaments).values({ id: 'current', name: 'Rally', date: '2026-12-29', venue: 'Bratislava', refereePinHash: 'pin-hash-secret' });
  await db.insert(divisions).values({ id: 'd1', tournamentId: 'current', name: 'Muži', stage: 'group_stage' });
  await db.insert(tables).values({ id: 'table-1', tournamentId: 'current', label: 'Stôl 1' });
  const person = (id: string, name: string) => ({ tournamentId: 'current',
    id, name, age: 15, sex: 'M', phone: '+421900111222', email: 'private@example.test', personalTokenHash: 'token-hash-secret',
  });
  await db.insert(players).values([
    person(A, 'Jozef Horváth'), person(B, 'Peter Novák'), person(C, 'Ján Varga'), person(D, 'Martin Tóth'),
  ]);
  await db.insert(matches).values([
    { id: M1, divisionId: 'd1', round: 1, playerAId: A, playerBId: B, tableId: 'table-1', queuePosition: 1, status: 'called', bestOf: 3 },
    { id: M2, divisionId: 'd1', round: 2, playerAId: C, playerBId: D, tableId: 'table-1', queuePosition: 2, status: 'scheduled', bestOf: 3 },
  ]);
}

async function version(db: Db, id: string) {
  return (await db.select({ v: matches.version }).from(matches).where(eq(matches.id, id)))[0]!.v;
}

async function readBoth(db: Db) {
  const app = appFor(db);
  const one = await app.request('/api/public/tables/table-1');
  const all = await app.request('/api/public/tables');
  expect(one.status).toBe(200);
  expect(all.status).toBe(200);
  const table = (await one.json()) as PublicTableSnapshot;
  const list = (await all.json()) as PublicTables;
  expectPublicResponse(table, publicTableSnapshotSchema);
  expectPublicResponse(list, publicTablesSchema);
  return { table, listed: list.tables[0], text: JSON.stringify(table) + JSON.stringify(list) };
}

/** Never on a public table answer: the lock, the device, contact details, age, sex or hashes. */
const LEAKS = ['device-referee-1', 'device-referee-2', 'private@example.test', '+421900111222', 'hash-secret'];
const LEAK_KEYS = /"(lockDeviceId|lockExpiry|deviceId|age|sex|phone|email|personalTokenHash|version)"/;

describe('SCO-003 AC3 / DSH-007 AC2: the referee’s typed name on the public table snapshot (#971)', () => {
  it('SCO-003 AC3: before the start there is no referee name; after the start the match in play carries the typed name', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const before = await readBoth(db);
      expect(before.table.current).toBeNull();
      expect(before.listed.current).toBeNull();
      expect(before.text).not.toContain('refereeName');
      // The public single-table read is shared for SNAPSHOT_KEEP_MS (LIV-005 Default): let it expire.
      await new Promise((resolve) => setTimeout(resolve, SNAPSHOT_KEEP_MS + 50));

      await startMatch(db, M1, { version: await version(db, M1), refereeName: 'Katarína Molnárová', firstServer: 'A', deviceId: 'device-referee-1' });

      const after = await readBoth(db);
      expect(after.table.current).toMatchObject({ matchId: M1, playerA: 'Jozef Horváth', refereeName: 'Katarína Molnárová' });
      expect(after.listed.current).toEqual(after.table.current);
      // DSH-007 AC2: the queue's next games never carry a referee.
      expect(after.table.queue.map((q) => [q.matchId, q.playerA])).toEqual([[M2, 'Ján Varga']]);
      for (const item of after.table.queue) expect(item).not.toHaveProperty('refereeName');
      expect(after.text.match(/"refereeName"/g)).toHaveLength(2); // once per answer, on `current` only
      for (const leak of LEAKS) expect(after.text).not.toContain(leak);
      expect(after.text).not.toMatch(LEAK_KEYS);
    } finally {
      await cleanup();
    }
  });

  it('DSH-007 AC2: a referee takeover shows the new referee’s typed name, and no device of either phone', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      await startMatch(db, M1, { version: await version(db, M1), refereeName: 'Katarína Molnárová', firstServer: 'A', deviceId: 'device-referee-1' });
      await takeOverMatch(db, M1, { version: await version(db, M1), refereeName: 'Zuzana Balážová', confirmed: true, deviceId: 'device-referee-2' });

      const after = await readBoth(db);
      expect(after.table.current?.refereeName).toBe('Zuzana Balážová');
      expect(after.listed.current?.refereeName).toBe('Zuzana Balážová');
      expect(after.text).not.toContain('Katarína Molnárová');
      for (const leak of LEAKS) expect(after.text).not.toContain(leak);
      expect(after.text).not.toMatch(LEAK_KEYS);
    } finally {
      await cleanup();
    }
  });

  it('PRV-001: a match in play with no typed name answers null, never another referee field', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      await db.update(matches).set({ status: 'in_play', lockDeviceId: 'device-referee-1', lockExpiry: new Date(Date.now() + 60_000) }).where(eq(matches.id, M1));
      const after = await readBoth(db);
      expect(after.table.current).toMatchObject({ matchId: M1, refereeName: null });
      for (const leak of LEAKS) expect(after.text).not.toContain(leak);
      expect(after.text).not.toMatch(LEAK_KEYS);
    } finally {
      await cleanup();
    }
  });
});
