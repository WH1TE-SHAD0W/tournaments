import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { getOrCreateTournament } from '../service.js';
import { createTournamentRoutes } from '../routes.js';
import { Hono } from 'hono';

// REG-001 AC4 (#1226) and PLT-001 AC3: there is no key. Reopening opens the same address again; closing and opening change
// the version, so a screen that holds the old one is refused (409). The stored marker is never in a reply.
describe('REG-001: the tournament version follows the registration window', () => {
  it('REG-001 AC4: opening an open window changes nothing; close and reopen change the version, and a change sent with the old version is refused with 409', async () => {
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

      const first = (await (await patch({ registrationAction: 'open' }, 'req-ver-1')).json()) as { version: string; registrationOpen: boolean };
      expect(first.registrationOpen).toBe(true);
      expect(first).not.toHaveProperty('registrationKey');
      const marker = (await getOrCreateTournament(db)).registrationKeyHash as string;
      expect(marker).toMatch(/^[0-9a-f]{64}$/);

      // Another admin opens again while the window is open: nothing changes (no new code to print).
      const again = (await (await patch({ registrationAction: 'open' }, 'req-ver-2')).json()) as { version: string };
      expect(again.version).toBe(first.version);
      expect((await getOrCreateTournament(db)).registrationKeyHash).toBe(marker);

      // Close and reopen: a new version each time.
      const closed = (await (await patch({ registrationAction: 'close' }, 'req-ver-3')).json()) as { version: string; registrationOpen: boolean };
      expect(closed.registrationOpen).toBe(false);
      const reopened = (await (await patch({ registrationAction: 'open' }, 'req-ver-4')).json()) as { version: string; registrationOpen: boolean };
      expect(reopened.registrationOpen).toBe(true);
      expect(new Set([first.version, closed.version, reopened.version]).size).toBe(3);

      // A close sent with the version the screen held before is refused, and changes nothing.
      const stale = await patch({ registrationAction: 'close', expectedVersion: first.version }, 'req-ver-5');
      expect(stale.status).toBe(409);
      const staleBody = (await stale.json()) as { code: string };
      expect(staleBody.code).toBe('STALE_VERSION');
      const storedNow = (await getOrCreateTournament(db)).registrationKeyHash as string;
      expect(storedNow).not.toBeNull();

      // No reply carries the stored marker, in any form.
      for (const body of [first, again, closed, reopened, staleBody].map((b) => JSON.stringify(b))) {
        expect(body).not.toContain(marker);
        expect(body).not.toContain(storedNow);
      }
    } finally {
      await cleanup();
    }
  });
});
