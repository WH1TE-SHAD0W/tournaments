import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { createTestDatabase } from '../../../lib/test-db.js';
import { getOrCreateTournament } from '../service.js';
import { createTournamentRoutes } from '../routes.js';
import { auditEntries } from '../../audit/schema.js';

// Synthetic tournament details only (the venue and name are made up for this test).
const allowAdmin = async (_c: unknown, next: () => Promise<Response | void>) => next();
const refuseAdmin = async (c: { json: (body: unknown, status: number) => Response }) => c.json({ code: 'UNAUTHORIZED' }, 401);

function patch(body: unknown, requestId: string) {
  return {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'x-request-id': requestId },
    body: JSON.stringify(body),
  };
}

describe('ADM-002: tournament details route (name, venue and date)', () => {
  it('ADM-002 AC1: the admin reads name, venue, date and a version, never a hash or the PIN', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const app = new Hono().route('/api/tournament', createTournamentRoutes(db, allowAdmin as never));
      const res = await app.request('/api/tournament');
      expect(res.status).toBe(200);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body).toMatchObject({ name: 'Rally — Slovenský pohár', date: '2026-12-29', venue: expect.any(String) });
      expect(typeof body.version).toBe('string');
      const text = JSON.stringify(body);
      expect(text).not.toMatch(/refereePinHash|registrationKeyHash|pinVersion/);
    } finally {
      await cleanup();
    }
  });

  it('ADM-002 AC1: saves name, venue and date, and the audit entry holds the old and the new values', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const app = new Hono().route('/api/tournament', createTournamentRoutes(db, allowAdmin as never));
      const before = (await (await app.request('/api/tournament')).json()) as { version: string };

      const res = await app.request('/api/tournament', patch({ name: '  Jesenný pohár  ', venue: 'Košice', date: '2027-01-16', expectedVersion: before.version }, 'req-setup-1'));
      expect(res.status).toBe(200);
      const body = (await res.json()) as { name: string; venue: string; date: string; version: string };
      expect(body).toMatchObject({ name: 'Jesenný pohár', venue: 'Košice', date: '2027-01-16' });
      expect(body.version).not.toBe(before.version);

      const entries = await db.select().from(auditEntries);
      const entry = entries.find((e) => e.what === 'tournament.update');
      expect(entry).toBeDefined();
      expect(entry!.before).toMatchObject({ name: 'Rally — Slovenský pohár', date: '2026-12-29' });
      expect(entry!.after).toMatchObject({ name: 'Jesenný pohár', venue: 'Košice', date: '2027-01-16' });
    } finally {
      await cleanup();
    }
  });

  it('ADM-002 AC1: an impossible or non-ISO date is refused with the field named, and nothing changes', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const app = new Hono().route('/api/tournament', createTournamentRoutes(db, allowAdmin as never));
      for (const date of ['2026-02-30', '29.12.2026', '']) {
        const res = await app.request('/api/tournament', patch({ date }, `req-date-${date || 'empty'}`));
        expect(res.status).toBe(400);
        expect(await res.json()).toMatchObject({ code: 'VALIDATION_ERROR', field: 'date' });
      }
      expect((await getOrCreateTournament(db)).date).toBe('2026-12-29');
    } finally {
      await cleanup();
    }
  });

  it('ADM-002 AC1: an empty or over-long name and venue are refused, and a key outside the form is refused', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const app = new Hono().route('/api/tournament', createTournamentRoutes(db, allowAdmin as never));
      const emptyName = await app.request('/api/tournament', patch({ name: '   ' }, 'req-name-empty'));
      expect(emptyName.status).toBe(400);
      expect(await emptyName.json()).toMatchObject({ code: 'VALIDATION_ERROR', field: 'name' });
      const longVenue = await app.request('/api/tournament', patch({ venue: 'x'.repeat(121) }, 'req-venue-long'));
      expect(longVenue.status).toBe(400);
      expect(await longVenue.json()).toMatchObject({ code: 'VALIDATION_ERROR', field: 'venue' });
      // The lifecycle moves only through /start and /complete (ADM-002 AC2).
      const status = await app.request('/api/tournament', patch({ status: 'Running' }, 'req-status-key'));
      expect(status.status).toBe(400);
      expect((await getOrCreateTournament(db)).status).toBe('Draft');
    } finally {
      await cleanup();
    }
  });

  it('ADM-002 AC1: an update that carries a stale version is refused with 409 and changes nothing', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const app = new Hono().route('/api/tournament', createTournamentRoutes(db, allowAdmin as never));
      const first = (await (await app.request('/api/tournament')).json()) as { version: string };
      // A second admin saves first.
      const other = await app.request('/api/tournament', patch({ venue: 'Žilina', expectedVersion: first.version }, 'req-other-admin'));
      expect(other.status).toBe(200);

      const stale = await app.request('/api/tournament', patch({ name: 'Prepísaný názov', expectedVersion: first.version }, 'req-stale'));
      expect(stale.status).toBe(409);
      const body = (await stale.json()) as { code: string; current: { name: string; venue: string } };
      expect(body.code).toBe('STALE_VERSION');
      expect(body.current).toMatchObject({ name: 'Rally — Slovenský pohár', venue: 'Žilina' });
      expect((await getOrCreateTournament(db)).name).toBe('Rally — Slovenský pohár');
    } finally {
      await cleanup();
    }
  });

  it('ADM-002 AC1: a request the admin check refuses changes nothing', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const app = new Hono().route('/api/tournament', createTournamentRoutes(db, refuseAdmin as never));
      const res = await app.request('/api/tournament', patch({ venue: 'Nitra' }, 'req-no-session'));
      expect(res.status).toBe(401);
      expect((await getOrCreateTournament(db)).venue).not.toBe('Nitra');
    } finally {
      await cleanup();
    }
  });
});
