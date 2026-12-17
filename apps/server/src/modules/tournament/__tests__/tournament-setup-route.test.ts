import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { createTestDatabase } from '../../../lib/test-db.js';
import { getOrCreateTournament, updateTournamentDetails } from '../service.js';
import { createTournamentRoutes } from '../routes.js';
import { auditEntries } from '../../audit/schema.js';

// Synthetic tournament details only (the venue and name are made up for this test).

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
      const app = new Hono().route('/api/tournament', createTournamentRoutes(db));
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
      const app = new Hono().route('/api/tournament', createTournamentRoutes(db));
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
      const app = new Hono().route('/api/tournament', createTournamentRoutes(db));
      for (const date of ['2026-02-30', '29.12.2026', '1999-12-31', '']) {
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
      const app = new Hono().route('/api/tournament', createTournamentRoutes(db));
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
      const app = new Hono().route('/api/tournament', createTournamentRoutes(db));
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
});

describe('ADM-002 AC1: a settings change keeps the nested values it does not name', () => {
  it('ADM-002 AC1: a change of one standings point keeps the other two, and a change of the playoff rounds keeps the group format', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      await updateTournamentDetails(db, { settings: { standingsPoints: { winPoints: 2, playedLossPoints: 1, walkoverLossPoints: 0 }, matchFormats: { group: 5, playoffRounds: { semi: 5 } } } }, 'admin@example.test');
      await updateTournamentDetails(db, { settings: { standingsPoints: { winPoints: 3 } } }, 'admin@example.test');
      await updateTournamentDetails(db, { settings: { matchFormats: { playoffRounds: { final: 7 } } } }, 'admin@example.test');
      const settings = JSON.parse((await getOrCreateTournament(db)).settings) as {
        standingsPoints: Record<string, number>;
        matchFormats: { group: number; playoffRounds: Record<string, number> };
      };
      expect(settings.standingsPoints).toEqual({ winPoints: 3, playedLossPoints: 1, walkoverLossPoints: 0 });
      // The stored semi-final round is kept: the playoff rounds merge round by round.
      expect(settings.matchFormats).toEqual({ group: 5, playoffRounds: { semi: 5, final: 7 } });
    } finally {
      await cleanup();
    }
  });
});
