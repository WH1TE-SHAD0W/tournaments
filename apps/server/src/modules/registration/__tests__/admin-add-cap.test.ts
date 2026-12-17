import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { createTestDatabase } from '../../../lib/test-db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { getOrCreateTournament } from '../../tournament/service.js';
import { tournaments } from '../../tournament/schema.js';
import { createRegistrationRoutes } from '../routes.js';
import { players } from '../schema.js';

describe('REG-005 AC1 & ADM-003: the admin add answers its errors with their status and code', () => {
  it('REG-005 AC1: POST /api/admin/players past the player cap answers 409 REGISTRATION_FULL, not 500, and adds nobody', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      await db.update(tournaments).set({ settings: JSON.stringify({ playerCap: 1, waitlistEnabled: false }) });
      const app = registerErrorHandlers(new Hono().route('/api/admin/players', createRegistrationRoutes(db)));
      const add = (name: string, id: string) =>
        app.request('/api/admin/players', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-request-id': id },
          body: JSON.stringify({ name, age: 30, sex: 'M' }),
        });

      expect((await add('Jozef Horváth', 'req-cap-first')).status).toBe(201);
      const full = await add('Mária Kováčová', 'req-cap-second');
      expect(full.status).toBe(409);
      expect(await full.json()).toEqual({ code: 'REGISTRATION_FULL' });
      expect(await db.select().from(players)).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });
});
