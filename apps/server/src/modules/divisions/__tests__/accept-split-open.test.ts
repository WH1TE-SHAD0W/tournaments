import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { tournaments } from '../../tournament/schema.js';
import { players } from '../../registration/schema.js';
import { divisions } from '../schema.js';
import { createDivisionsRoutes } from '../routes.js';
import { createDivisionsService } from '../service.js';

// DIV-002 AC2-3 on the server: an accept refuses a target that is not open, whatever `manual` says, and stores nothing
// when it refuses; an explicit `manual: false` is automatic, so a second admin's accept leaves the players automatic.
// Synthetic data only: Slovak sample names and made-up tokens.

async function setup() {
  const { db, cleanup } = await createTestDatabase();
  await db.insert(tournaments).values({
    id: 'current',
    name: 'Slovenský pohár 2026',
    date: '2026-12-29',
    venue: 'Bratislava',
    status: 'Draft',
    refereePinHash: 'dummyhash',
  });
  await createDivisionsService().createDefaultDivisions(db, 'current');
  const rows = await db.select().from(divisions);
  const idOf = (name: string) => {
    const found = rows.find((d) => d.name === name);
    if (!found) throw new Error(`missing division ${name}`);
    return found.id;
  };
  const men = idOf('Muži 18–35');
  const women = idOf('Ženy');
  const p1 = randomUUID();
  const p2 = randomUUID();
  await db.insert(players).values([
    { tournamentId: 'current', id: p1, name: 'Ján Kováč', age: 24, sex: 'M', status: 'active', source: 'qr', divisionId: null, personalTokenHash: 'test-token-not-real-open-1' },
    { tournamentId: 'current', id: p2, name: 'Mária Horváthová', age: 28, sex: 'F', status: 'active', source: 'qr', divisionId: null, personalTokenHash: 'test-token-not-real-open-2' },
  ]);
  const app = registerErrorHandlers(new Hono().route('/api/divisions', createDivisionsRoutes(db)));
  return { db, cleanup, app, men, women, p1, p2 };
}

async function accept(app: Hono, assignments: unknown[]) {
  return app.request('/api/divisions/suggestion/accept', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-request-id': randomUUID() },
    body: JSON.stringify({ assignments }),
  });
}

describe('DIV-002 AC2: an accept never writes into a division that is not open', () => {
  it('DIV-002 AC2: an automatic row (manual false) into a started division is refused with 409 MATCH_LOCKED, and nothing is stored, not even the other rows', async () => {
    const t = await setup();
    try {
      await t.db.update(divisions).set({ stage: 'started' }).where(eq(divisions.id, t.men));
      const res = await accept(t.app, [
        { playerId: t.p1, divisionId: t.men, manual: false },
        { playerId: t.p2, divisionId: t.women, manual: false },
      ]);
      expect(res.status).toBe(409);
      expect(((await res.json()) as { code: string }).code).toBe('MATCH_LOCKED');
      const stored = await t.db.select().from(players);
      expect(stored.every((p) => p.divisionId === null)).toBe(true);
    } finally {
      await t.cleanup();
    }
  });

  it('DIV-002 AC2: a hand-edited row (manual true) into a started division is refused with 409 MATCH_LOCKED too, and stores nothing', async () => {
    const t = await setup();
    try {
      await t.db.update(divisions).set({ stage: 'started' }).where(eq(divisions.id, t.men));
      const res = await accept(t.app, [
        { playerId: t.p1, divisionId: t.men, manual: true },
        { playerId: t.p2, divisionId: t.women, manual: true },
      ]);
      expect(res.status).toBe(409);
      expect(((await res.json()) as { code: string }).code).toBe('MATCH_LOCKED');
      const stored = await t.db.select().from(players);
      expect(stored.every((p) => p.divisionId === null && p.divisionManual === false)).toBe(true);
    } finally {
      await t.cleanup();
    }
  });
});

describe('DIV-002 AC2-3: an explicit manual flag is honoured; a second admin leaves the players automatic', () => {
  it('DIV-002 AC2: an explicit manual false is stored as automatic, even where the chosen division differs from the suggestion', async () => {
    const t = await setup();
    try {
      // Player p2 (28, F) is suggested for Ženy; the admin's choice here is an open men's division, sent with manual false.
      const res = await accept(t.app, [{ playerId: t.p2, divisionId: t.men, manual: false }]);
      expect(res.status).toBe(200);
      const [row] = await t.db.select().from(players).where(eq(players.id, t.p2));
      expect(row.divisionId).toBe(t.men);
      expect(row.divisionManual).toBe(false);
    } finally {
      await t.cleanup();
    }
  });

  it('DIV-002 AC3: a second admin accepting the same rows with manual false leaves the players automatic (divisionManual stays false)', async () => {
    const t = await setup();
    try {
      const rows = [
        { playerId: t.p1, divisionId: t.men, manual: false },
        { playerId: t.p2, divisionId: t.women, manual: false },
      ];
      expect((await accept(t.app, rows)).status).toBe(200);
      const second = await accept(t.app, rows);
      expect(second.status).toBe(200);
      const stored = await t.db.select().from(players);
      expect(stored.find((p) => p.id === t.p1)).toMatchObject({ divisionId: t.men, divisionManual: false });
      expect(stored.find((p) => p.id === t.p2)).toMatchObject({ divisionId: t.women, divisionManual: false });
    } finally {
      await t.cleanup();
    }
  });
});
