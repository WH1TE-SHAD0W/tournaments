import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { getOrCreateTournament } from '../service.js';
import { createTournamentRoutes } from '../routes.js';
import { Hono } from 'hono';

// REG-001 AC4 and PLT-001 AC3: a new code by another admin changes the version, so a screen that holds the old one is refused
// (409) instead of sending a change against a code it no longer shows. The stored hash is never in a reply.
describe('REG-001: the tournament version follows the registration key', () => {
  it('REG-001 AC4: opening again (a new code) changes the version, and a change sent with the old version is refused with 409', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const app = new Hono().route('/api/tournament', createTournamentRoutes(db));
      const patch = (body: unknown, requestId: string) =>
        app.request('/api/tournament', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', 'x-request-id': requestId },
          body: JSON.stringify(body),
        });

      const first = (await (await patch({ registrationAction: 'open' }, 'req-ver-1')).json()) as { version: string; registrationKey: string };

      // Another admin opens again while the window is open: a new code, so a new version.
      const second = (await (await patch({ registrationAction: 'open' }, 'req-ver-2')).json()) as { version: string; registrationKey: string };
      expect(second.registrationKey).not.toBe(first.registrationKey);
      expect(second.version).not.toBe(first.version);
      const storedHash = (await getOrCreateTournament(db)).registrationKeyHash as string;
      expect(storedHash).toMatch(/^[0-9a-f]{64}$/);

      // A renew sent with the version the screen held before that change is refused, and changes nothing.
      const stale = await patch({ registrationAction: 'open', expectedVersion: first.version }, 'req-ver-3');
      expect(stale.status).toBe(409);
      const staleBody = (await stale.json()) as { code: string };
      expect(staleBody.code).toBe('STALE_VERSION');
      expect((await getOrCreateTournament(db)).registrationKeyHash).toBe(storedHash);

      // No reply carries the stored hash, in any form.
      const bodies = [JSON.stringify(first), JSON.stringify(second), JSON.stringify(staleBody)];
      for (const body of bodies) expect(body).not.toContain(storedHash);
    } finally {
      await cleanup();
    }
  });
});
