import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { and, eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import type { Db } from '../../../lib/db.js';
import { tournaments } from '../../tournament/schema.js';
import { players } from '../../registration/schema.js';
import { acceptPlayer, addPlayerByHand, executeBulkImport, registerPlayer } from '../../registration/service.js';
import { createRegistrationRoutes } from '../../registration/routes.js';
import { auditEntries } from '../../audit/schema.js';
import { divisions } from '../schema.js';
import { groups, groupMemberships } from '../group-schema.js';
import { createDivisionsRoutes } from '../routes.js';
import { createDivisionsService } from '../service.js';

// DIV-012 (phases and the stats block), DIV-004 item 3 (a start takes its fitting players and leaves registration open)
// and REG-006 (a late registrant is never placed by the system), #1317. Synthetic Slovak names (docs/05-slovak.md).

const T = 'phases-t';
const service = createDivisionsService();

async function seedTournament(db: Db) {
  await db.insert(tournaments).values({
    id: T,
    name: 'Vianočný turnaj',
    date: '2026-12-29',
    venue: 'Trnava',
    status: 'Running',
    refereePinHash: 'dummyhash',
    // REG-001: the window is open while this marker is set.
    registrationKeyHash: 'open',
  });
}

async function division(db: Db, id: string, minAge: number, maxAge: number, sexRule: 'any' | 'male' | 'female' = 'any', extra: Partial<typeof divisions.$inferInsert> = {}) {
  await db.insert(divisions).values({ id, tournamentId: T, name: id, minAge, maxAge, sexRule, groupSize: 3, ...extra });
}

async function player(db: Db, name: string, age: number | null, sex: 'M' | 'F' | null, extra: Partial<typeof players.$inferInsert> = {}) {
  const id = randomUUID();
  await db.insert(players).values({ id, tournamentId: T, name, age, sex, status: 'active', source: 'admin', personalTokenHash: `h-${id}`, arrivedAt: new Date(), ...extra });
  return id;
}

async function row(db: Db, id: string) {
  const [p] = await db.select().from(players).where(eq(players.id, id));
  return p;
}

function app(db: Db) {
  return registerErrorHandlers(new Hono().route('/api/divisions', createDivisionsRoutes(db)));
}

async function post(db: Db, path: string, body: unknown, requestId: string = randomUUID()) {
  return app(db).request(`/api/divisions${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-request-id': requestId },
    body: JSON.stringify(body),
  });
}

describe('DIV-004 item 3 (#1317): a start takes the fitting players of its phase and leaves registration open', () => {
  it('DIV-004 AC3: the start stores every fitting active player of its phase, the confirmation count matches, registration stays open', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedTournament(db);
      await division(db, 'young', 0, 12);
      await division(db, 'teen', 13, 17);
      const a = await player(db, 'Peter Novák', 9, 'M');
      const b = await player(db, 'Lucia Sokolová', 11, 'F');
      const c = await player(db, 'Ján Vlček', 7, 'M', { divisionId: 'teen' }); // stored in another pool division, fits young
      const d = await player(db, 'Zuzana Bieliková', 15, 'F'); // fits teen, not young
      const e = await player(db, 'Martin Horváth', 8, 'M', { divisionId: 'teen', divisionManual: true }); // moved by hand
      const f = await player(db, 'Eva Kováčová', 10, 'F', { status: 'withdrawn' });
      const g = await player(db, 'Tomáš Baláž', 10, 'M', { phase: 2 }); // another phase

      const sizes = await service.getDivisionGroupSizes(db, 'young');
      expect(sizes.playerCount).toBe(3);

      const res = await post(db, '/young/start', {});
      expect(res.status).toBe(200);
      const body = (await res.json()) as { lockedSummary: { registrationClosed: boolean }; memberships: unknown[] };
      expect(body.lockedSummary.registrationClosed).toBe(false);
      expect(body.memberships).toHaveLength(3);

      expect((await row(db, a)).divisionId).toBe('young');
      expect((await row(db, b)).divisionId).toBe('young');
      expect((await row(db, c)).divisionId).toBe('young');
      expect((await row(db, d)).divisionId).toBeNull();
      expect((await row(db, e)).divisionId).toBe('teen');
      expect((await row(db, f)).divisionId).toBeNull();
      expect((await row(db, g)).divisionId).toBeNull();

      const [t] = await db.select().from(tournaments).where(eq(tournaments.id, T));
      expect(t.registrationKeyHash).toBe('open');

      const [entry] = await db.select().from(auditEntries).where(eq(auditEntries.what, 'division.start'));
      expect(entry.after).toMatchObject({ takenCount: 3, releasedCount: 0 });
      expect(JSON.stringify(entry.after)).not.toContain('Novák');
    } finally {
      await cleanup();
    }
  });

  it('DIV-004 AC3: a player the division holds who now fits another pool division is released to it, not taken', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedTournament(db);
      await division(db, 'young', 0, 12);
      await division(db, 'teen', 13, 17);
      const kept = await player(db, 'Peter Novák', 9, 'M', { divisionId: 'young' });
      const moved = await player(db, 'Lucia Sokolová', 14, 'F', { divisionId: 'young' }); // her age was corrected
      await player(db, 'Ján Vlček', 10, 'M');
      expect((await service.getDivisionGroupSizes(db, 'young')).playerCount).toBe(2);
      await service.startDivision(db, 'young', {});
      expect((await row(db, kept)).divisionId).toBe('young');
      expect((await row(db, moved)).divisionId).toBe('teen');
    } finally {
      await cleanup();
    }
  });

  it('REG-006 AC3, DIV-012 AC5: a player who registers after the start is not placed in the started division', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedTournament(db);
      await division(db, 'young', 0, 12);
      for (const [name, age] of [['Peter Novák', 9], ['Ján Vlček', 10], ['Martin Horváth', 11]] as const) await player(db, name, age, 'M');
      await service.startDivision(db, 'young', {});
      const late = await addPlayerByHand(db, { name: 'Tomáš Baláž', age: 10, sex: 'M' }, 'admin@example.test', false, T);
      const stored = await row(db, late.player.id);
      expect(stored.divisionId).toBeNull();
      expect(stored.phase).toBe(1);
    } finally {
      await cleanup();
    }
  });
});

describe('DIV-012 (#1317): phases and "Vytvoriť ďalšiu fázu"', () => {
  it('DIV-012 AC1: a new player is stored in the latest phase; a hand move takes the division\'s phase', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedTournament(db);
      await division(db, 'old', 0, 12, 'any', { stage: 'started' });
      const before = await addPlayerByHand(db, { name: 'Peter Novák', age: 30, sex: 'M' }, 'admin@example.test', false, T);
      expect((await row(db, before.player.id)).phase).toBe(1);
      await service.createNextPhase(db, T);
      const after = await addPlayerByHand(db, { name: 'Ján Vlček', age: 30, sex: 'M' }, 'admin@example.test', false, T);
      expect((await row(db, after.player.id)).phase).toBe(2);

      await db.insert(groups).values({ id: 'old-a', divisionId: 'old', name: 'Skupina A' });
      await service.movePlayersDivision(db, { playerIds: [after.player.id], targetDivisionId: 'old', targetGroupId: 'old-a' });
      expect((await row(db, after.player.id)).phase).toBe(1);
    } finally {
      await cleanup();
    }
  });

  it('DIV-012 AC3: the new phase takes every active player not in a started division and every pool division; one audit entry with counts', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedTournament(db);
      await division(db, 'started', 0, 12, 'any', { stage: 'started' });
      await division(db, 'waiting', 13, 17);
      const playing = await player(db, 'Peter Novák', 9, 'M', { divisionId: 'started' });
      const waiting = await player(db, 'Lucia Sokolová', 14, 'F', { divisionId: 'waiting' });
      const free = await player(db, 'Ján Vlček', 40, 'M');
      const withdrawn = await player(db, 'Eva Kováčová', 40, 'F', { status: 'withdrawn' });

      const res = await post(db, '/next-phase', {}, 'req-next-phase-1');
      expect(res.status).toBe(201);
      const body = await res.json();
      expect(body).toEqual({ phase: 2, movedPlayerCount: 2, movedDivisionCount: 1, createdDivisionId: null });

      expect((await row(db, playing)).phase).toBe(1);
      expect((await row(db, waiting))).toMatchObject({ phase: 2, divisionId: 'waiting' });
      expect((await row(db, free)).phase).toBe(2);
      expect((await row(db, withdrawn)).phase).toBe(1);
      const divs = new Map((await db.select().from(divisions).where(eq(divisions.tournamentId, T))).map((d) => [d.id, d.phase]));
      expect(divs.get('started')).toBe(1);
      expect(divs.get('waiting')).toBe(2);
      expect(divs.size).toBe(2);

      const entries = await db.select().from(auditEntries).where(eq(auditEntries.what, 'division.next_phase'));
      expect(entries).toHaveLength(1);
      expect(entries[0].after).toMatchObject({ phase: 2, movedPlayerCount: 2, movedDivisionCount: 1 });
      expect(JSON.stringify(entries[0].after)).not.toMatch(/Sokolová|Vlček/);

      // PLT-001: the same request id answers the first result and moves nothing again.
      const again = await post(db, '/next-phase', {}, 'req-next-phase-1');
      expect(await again.json()).toEqual(body);
      expect(await db.select().from(auditEntries).where(eq(auditEntries.what, 'division.next_phase'))).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('DIV-012 AC3 d: with no pool division to move, the new phase gets one division 0 to the lower median age, any sex', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedTournament(db);
      await division(db, 'started', 0, 12, 'any', { stage: 'started' });
      for (const [name, age] of [['Peter Novák', 14], ['Ján Vlček', 40], ['Lucia Sokolová', 16], ['Martin Horváth', 25]] as const) await player(db, name, age, 'M');
      const result = await service.createNextPhase(db, T);
      expect(result.movedDivisionCount).toBe(0);
      const [created] = await db.select().from(divisions).where(and(eq(divisions.tournamentId, T), eq(divisions.phase, 2)));
      expect(created).toMatchObject({ id: result.createdDivisionId, name: 'Fáza 2', minAge: 0, maxAge: 16, sexRule: 'any', stage: 'pool' });
    } finally {
      await cleanup();
    }
  });

  it('DIV-012 AC3 d: without a player age the new division covers 0–18', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedTournament(db);
      await division(db, 'started', 0, 12, 'any', { stage: 'started' });
      await player(db, 'Peter Novák', null, null);
      const result = await service.createNextPhase(db, T);
      const [created] = await db.select().from(divisions).where(eq(divisions.id, result.createdDivisionId!));
      expect(created).toMatchObject({ minAge: 0, maxAge: 18 });
    } finally {
      await cleanup();
    }
  });

  it('DIV-012 AC3: with nothing to move the request is refused with 409 and no phase is created', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedTournament(db);
      await division(db, 'started', 0, 12, 'any', { stage: 'started' });
      await player(db, 'Peter Novák', 9, 'M', { divisionId: 'started' });
      const res = await post(db, '/next-phase', {});
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'CONFLICT', field: 'phase' });
      expect(await db.select().from(auditEntries).where(eq(auditEntries.what, 'division.next_phase'))).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });

  it('DIV-012 AC4, DIV-001 AC6: a timeline edit in one phase moves only that phase\'s players', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedTournament(db);
      await division(db, 'a1', 0, 12);
      await division(db, 'b1', 13, 17);
      await division(db, 'a2', 0, 12, 'any', { phase: 2 });
      const other = await player(db, 'Peter Novák', 11, 'M', { divisionId: 'a2', phase: 2 });
      const same = await player(db, 'Ján Vlček', 11, 'M', { divisionId: 'a1' });
      await service.updateDivision(db, 'b1', { minAge: 10 } as never);
      await service.updateDivision(db, 'a1', { maxAge: 9 } as never);
      expect((await row(db, same)).divisionId).toBe('b1');
      expect((await row(db, other)).divisionId).toBe('a2');
    } finally {
      await cleanup();
    }
  });

  it('DIV-003 AC1, DIV-012 AC4: a division is created in the phase named, never above the latest; merges stay within one phase', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedTournament(db);
      await division(db, 'p1', 0, 12);
      const created = await service.createDivision(db, { id: 'p1b', tournamentId: T, name: 'Kadeti', minAge: 13, maxAge: 17, phase: 1 } as never);
      expect(created.phase).toBe(1);
      const res = await post(db, '', { id: 'p9', tournamentId: T, name: 'Juniori', minAge: 13, maxAge: 17, phase: 9 });
      expect(res.status, await res.clone().text()).toBe(400);
      expect(await res.json()).toMatchObject({ field: 'phase' });

      await division(db, 'p2', 13, 17, 'any', { phase: 2 });
      const merge = await post(db, '/merge', { targetDivisionId: 'p1', sourceDivisionIds: ['p2'] });
      expect(merge.status).toBe(400);
      expect(await merge.json()).toMatchObject({ field: 'phase' });
    } finally {
      await cleanup();
    }
  });

  it('DIV-012 AC1, REG-006 AC1: QR registration, import and an accepted pending player land in the latest phase', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedTournament(db);
      await division(db, 'old', 0, 12, 'any', { stage: 'started' });
      const pendingId = await player(db, 'Eva Kováčová', 30, 'F', { status: 'pending' });
      await player(db, 'Peter Novák', 30, 'M');
      await service.createNextPhase(db, T);
      expect((await row(db, pendingId)).phase).toBe(1);

      const qr = await registerPlayer(db, { name: 'Ján Vlček', age: 30, sex: 'M' }, T);
      expect((await row(db, qr.player.id)).phase).toBe(2);
      await executeBulkImport(db, 'Martin Horváth,31,M', 'admin@example.test', { tournamentId: T });
      const [imported] = await db.select().from(players).where(and(eq(players.tournamentId, T), eq(players.name, 'Martin Horváth')));
      expect(imported.phase).toBe(2);
      await acceptPlayer(db, pendingId, 'admin@example.test', T);
      expect((await row(db, pendingId))).toMatchObject({ status: 'active', phase: 2 });
    } finally {
      await cleanup();
    }
  });

  it('ADM-003 AC1, DIV-001 AC7: the admin players list carries each player\'s phase and whether they are placed in a group', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedTournament(db);
      await player(db, 'Peter Novák', 30, 'M', { phase: 2 });
      // DIV-001 item 7 (#1333): a player placed in a group is flagged, so the screen counts them where stored.
      await division(db, 'kids', 0, 12);
      const placed = await player(db, 'Ján Vlček', 10, 'M', { divisionId: 'kids' });
      await db.insert(groups).values({ id: 'kids-a', divisionId: 'kids', name: 'A' });
      await db.insert(groupMemberships).values({ id: 'kids-a-1', groupId: 'kids-a', playerId: placed, position: 1 });
      const res = await registerErrorHandlers(new Hono().route('/players', createRegistrationRoutes(db))).request("/players");
      expect(res.status).toBe(200);
      const body = (await res.json()) as { players: Array<{ name: string; phase: number; inGroup: boolean }> };
      expect(body.players.find((p) => p.name === 'Peter Novák')).toMatchObject({ phase: 2, inGroup: false });
      expect(body.players.find((p) => p.name === 'Ján Vlček')).toMatchObject({ phase: 1, inGroup: true });
    } finally {
      await cleanup();
    }
  });

  it('DIV-012 AC4: a split stays in its phase, and the audit entry of a new phase belongs to the tournament', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedTournament(db);
      await division(db, 'started', 0, 9, 'any', { stage: 'started' });
      await division(db, 'kids', 10, 17);
      const kid = await player(db, 'Ján Vlček', 15, 'M', { divisionId: 'kids' });
      await service.createNextPhase(db, T);
      const [entry] = await db.select().from(auditEntries).where(eq(auditEntries.what, 'division.next_phase'));
      expect(entry.tournamentId).toBe(T);
      await service.splitDivision(db, {
        sourceDivisionId: 'kids',
        playerIds: [kid],
        newDivision: { id: 'teens', name: 'Kadeti', minAge: 14, maxAge: 17 },
      } as never);
      const [teens] = await db.select().from(divisions).where(eq(divisions.id, 'teens'));
      expect(teens.phase).toBe(2);
      expect((await row(db, kid))).toMatchObject({ divisionId: 'teens', phase: 2 });
    } finally {
      await cleanup();
    }
  });
});
