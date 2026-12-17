import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { count } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../../divisions/schema.js';
import { createPublicRoutes } from '../routes.js';
import { publicTournamentSchema } from '../schemas.js';
import { expectPublicResponse } from './public-fields.js';

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];
const URL = '/api/public/tournament';

function appFor(db: Db) {
  const app = new Hono().route('/api/public', createPublicRoutes(db));
  registerErrorHandlers(app);
  return app;
}

async function seed(db: Db) {
  await db.insert(tournaments).values({
    name: 'Rally — Slovenský pohár', date: '2026-12-29', venue: 'Bratislava', status: 'Running',
    settings: '{"secretSetting":true}', registrationKeyHash: 'reg-hash-secret', refereePinHash: 'pin-hash-secret', pinVersion: 7,
  });
  await db.insert(divisions).values([
    { id: 'd-ch', tournamentId: 'current', name: 'Chlapci', stage: 'playoffs', minAge: 5, maxAge: 17, sexRule: 'male' },
    { id: 'd-h', tournamentId: 'current', name: 'Hudáci', stage: 'pool' },
    { id: 'd-c', tournamentId: 'current', name: 'Cyrilovci', stage: 'group_stage' },
  ]);
}

describe('PLT-002 public tournament summary', () => {
  it('PLT-002 AC1: returns name, date, venue and the divisions with their stages, in Slovak order, without any login', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const res = await appFor(db).request(URL);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        name: 'Rally — Slovenský pohár',
        date: '2026-12-29',
        venue: 'Bratislava',
        divisions: [
          { id: 'd-c', name: 'Cyrilovci', stage: 'group_stage' },
          { id: 'd-h', name: 'Hudáci', stage: 'pool' },
          { id: 'd-ch', name: 'Chlapci', stage: 'playoffs' },
        ],
      });
      expect(res.headers.get('cache-control')).toBe('public, max-age=10');
    } finally {
      await cleanup();
    }
  });

  it('PLT-002 AC2: answers 404 NOT_FOUND and writes nothing when no tournament exists', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const app = appFor(db);
      const res = await app.request(URL);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ code: 'NOT_FOUND' });
      expect(res.headers.get('cache-control')).toBe('no-store');
      await app.request(URL);
      expect((await db.select({ n: count() }).from(tournaments))[0]?.n).toBe(0);
      expect((await db.select({ n: count() }).from(divisions))[0]?.n).toBe(0);
    } finally {
      await cleanup();
    }
  });

  it('PRV-001 AC2: the response holds only the public fields, never settings, key or PIN data, or division rules', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const res = await appFor(db).request(URL);
      const text = await res.text();
      const body: unknown = JSON.parse(text);
      expectPublicResponse(body, publicTournamentSchema);
      for (const secret of ['reg-hash-secret', 'pin-hash-secret', 'secretSetting', 'pinVersion', 'minAge', 'sexRule', 'status']) {
        expect(text).not.toContain(secret);
      }
      expect(Object.keys(body as object).sort()).toEqual(['date', 'divisions', 'name', 'venue']);
    } finally {
      await cleanup();
    }
  });

  it('PRV-001 AC2: the field check fails on an unknown field and on a private-looking key', () => {
    const ok = { name: 'a', date: 'b', venue: 'c', divisions: [] };
    expect(() => expectPublicResponse({ ...ok, settings: {} }, publicTournamentSchema)).toThrow();
    expect(() => expectPublicResponse({ ...ok, divisions: [{ id: 'x', name: 'y', stage: 'pool', age: 3 }] }, publicTournamentSchema)).toThrow();
    expect(() => expectPublicResponse(ok, publicTournamentSchema)).not.toThrow();
  });
});
