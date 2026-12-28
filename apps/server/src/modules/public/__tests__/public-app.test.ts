import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../../divisions/schema.js';
import { players } from '../../registration/schema.js';
import { matches } from '../../scoring/schema.js';
import { publicTournamentSchema } from '../schemas.js';
import { expectPublicResponse } from './public-fields.js';

describe('PLT-002: public routes through the real app', () => {
  it('PLT-002 AC1/AC2: GET /api/public/tournament answers without a sign-in, with public fields only and no-store; nothing admin lives under /api/public', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await db.insert(tournaments).values({ id: 'current',
        name: 'Rally — Slovenský pohár', date: '2026-12-29', venue: 'Bratislava', status: 'Running', settings: '{"s":1}',
        registrationKeyHash: 'reg-hash-secret', refereePinHash: 'pin-hash-secret', pinVersion: 3,
      });
      await db.insert(divisions).values({ id: 'd1', tournamentId: 'current', name: 'Muži', stage: 'group_stage' });
      const [p] = await db.insert(players).values({ tournamentId: 'current',
        name: 'Ján Mrkvička', age: 31, sex: 'M', phone: '+421900111222', email: 'jan@example.test', personalTokenHash: 'token-hash-secret',
      }).returning();
      await db.insert(matches).values({
        id: 'm1', divisionId: 'd1', round: 1, playerAId: p!.id, refereeName: 'Rozhodca Eva', lockDeviceId: 'device-secret',
      });

      const app = createApp({ db });
      const res = await app.request('/api/public/tournament'); // no cookie, no PIN
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      const text = await res.text();
      expectPublicResponse(JSON.parse(text), publicTournamentSchema);
      expect(JSON.parse(text)).toEqual({
        name: 'Rally — Slovenský pohár', date: '2026-12-29', venue: 'Bratislava',
        divisions: [{ id: 'd1', name: 'Muži', stage: 'group_stage' }],
        tvTimeoutIcon: true,
        registrationOpen: true,
        registerCheck: true,
        support: null,
        anyCompleted: false,
      });
      for (const secret of ['+421', 'example.test', 'token-hash', 'reg-hash', 'pin-hash', 'Rozhodca', 'device-secret', 'Mrkvička', '31']) {
        expect(text).not.toContain(secret);
      }

      for (const path of ['/api/public/admin', '/api/public/admin/players', '/api/public/tournament/admin', '/api/public/players']) {
        const miss = await app.request(path);
        expect(miss.status, path).toBe(404);
        expect(await miss.json()).toEqual({ code: 'NOT_FOUND' });
      }
      // the admin API still needs a sign-in
      expect((await app.request('/api/admin/players')).status).toBe(401);
    } finally {
      await cleanup();
    }
  });

  it('PLT-002 AC2: with no tournament the public route answers 404 NOT_FOUND, no-store, and creates nothing', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const app = createApp({ db });
      const res = await app.request('/api/public/tournament');
      expect(res.status).toBe(404);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(await db.select().from(tournaments)).toHaveLength(0);
    } finally {
      await cleanup();
    }
  });
});
