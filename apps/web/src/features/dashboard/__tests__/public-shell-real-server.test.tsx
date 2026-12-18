// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { createApp as CreateApp } from '../../../../../server/src/app';
import type { createTestDatabase as CreateTestDatabase } from '../../../../../server/src/lib/test-db';

// The real server (createApp) and a real Postgres database answer the shell's one read, GET
// /api/public/tournament, and the answer is checked for public fields only (DSH-001 AC3, PRV-001).
// Plain node, no DOM: the rendering of the shell is covered by PublicShell.test.tsx with a fake API.
// (No jsdom globals are installed here: the web tests share workers, so they must not leak.)

type Database = Awaited<ReturnType<typeof CreateTestDatabase>>;
let database: Database;
let app: ReturnType<typeof CreateApp>;
let oldDbUrl: string | undefined;

beforeAll(async () => {
  oldDbUrl = process.env.DATABASE_URL;
  const { createApp } = await import('../../../../../server/src/app');
  const { createTestDatabase } = await import('../../../../../server/src/lib/test-db');
  const { tournaments } = await import('../../../../../server/src/modules/tournament/schema');
  database = await createTestDatabase();
  process.env.DATABASE_URL = database.connectionString;
  await database.db.insert(tournaments).values({ id: 'current',
    name: 'Rally — Slovenský pohár',
    date: '2026-12-29',
    venue: 'Bratislava',
    status: 'Running',
    refereePinHash: 'hash',
  });
  app = createApp({ db: database.db });
}, 60_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  if (oldDbUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = oldDbUrl;
  await database.cleanup();
}, 60_000);

describe('DSH-001 AC3: the shell reads public fields only, on the real server', () => {
  it('DSH-001 AC3: GET /api/public/tournament answers with name, date and venue and nothing about players, age, sex or contact', async () => {
    const res = await app.request('/api/public/tournament');
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    // the shell keeps only name, date and venue (useTournament); the server may add public divisions
    expect(Object.keys(body)).toEqual(expect.arrayContaining(['date', 'name', 'venue']));
    expect(Object.keys(body)).not.toEqual(expect.arrayContaining(['age', 'sex', 'email', 'phone']));
    expect(body.name).toBe('Rally — Slovenský pohár');
    expect(body.venue).toBe('Bratislava');
    expect(JSON.stringify(body)).not.toMatch(/age|sex|email|phone|hash/i);
  });
});
