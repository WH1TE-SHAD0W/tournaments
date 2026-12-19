import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { tournaments } from '../schema.js';
import { createTournamentRoutes } from '../routes.js';
import { auditEntries } from '../../audit/schema.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { Hono } from 'hono';
import * as rules from '@tournaments/rules';

describe('RUL-007 AC2, RUL-008 AC2, ADM-002 AC1 & PLT-001: Standings points and tiebreak order settings', () => {
  it('ADM-002 AC1, RUL-007 AC2 & RUL-008 AC2: should store and validate standings points and tiebreak order in tournament settings, computing standings on the fly', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const tournamentId = 'current';
      await db.insert(tournaments).values({
        id: tournamentId,
        name: 'Slovak Open 2026',
        date: '2026-12-29',
        venue: 'Bratislava',
        status: 'Draft',
        settings: JSON.stringify({
          standingsPoints: {
            winPoints: 3,
            playedLossPoints: 1,
            walkoverLossPoints: 0,
          },
          tiebreakOrder: ['set_diff', 'matches_won', 'point_diff', 'head_to_head'],
        }),
        refereePinHash: 'dummyhash',
      });
      const app = registerErrorHandlers(
        new Hono().route('/api/tournament', createTournamentRoutes(db))
      );

      // GET tournament details (ADM-002 AC1)
      const getRes = await app.request('/api/tournament');
      expect(getRes.status).toBe(200);
      const getBody = (await getRes.json()) as { settings: { standingsPoints: { winPoints: number }; tiebreakOrder: string[] } };
      expect(getBody.settings.standingsPoints.winPoints).toBe(3);
      expect(getBody.settings.tiebreakOrder).toEqual(['set_diff', 'matches_won', 'point_diff', 'head_to_head']);

      // Test rules integration for RUL-007 AC2 (calculateMatchPoints with config)
      const winPts = rules.calculateMatchPoints('win', getBody.settings.standingsPoints);
      expect(winPts).toBe(3);

      const lossPts = rules.calculateMatchPoints('played_loss', getBody.settings.standingsPoints);
      expect(lossPts).toBe(1);

      // PATCH tournament settings with updated standings points & tiebreak order, and test validation (PLT-001)
      const patchRes = await app.request('/api/tournament', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-request-id': 'req-settings-1',
        },
        body: JSON.stringify({
          settings: {
            standingsPoints: {
              winPoints: 2,
              playedLossPoints: 1,
              walkoverLossPoints: 0,
            },
            tiebreakOrder: ['head_to_head', 'matches_won', 'set_diff', 'point_diff'],
          },
        }),
      });
      expect(patchRes.status).toBe(200);
      const patchBody = (await patchRes.json()) as { settings: { standingsPoints: { winPoints: number }; tiebreakOrder: string[] } };
      expect(patchBody.settings.standingsPoints.winPoints).toBe(2);
      expect(patchBody.settings.tiebreakOrder[0]).toBe('head_to_head');

      // Verify audit entry recorded (PLT-001 / ADM-005)
      const audits = await db.select().from(auditEntries);
      expect(audits.some((a) => a.what === 'tournament.update')).toBe(true);

      // Invalid tiebreak criterion should return 400 VALIDATION_ERROR with failing field (PLT-001 AC1)
      const invalidRes = await app.request('/api/tournament', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-request-id': 'req-settings-invalid',
        },
        body: JSON.stringify({
          settings: {
            tiebreakOrder: ['invalid_criterion'],
          },
        }),
      });
      expect(invalidRes.status).toBe(400);
      const errBody = (await invalidRes.json()) as { code: string; field?: string };
      expect(errBody.code).toBe('VALIDATION_ERROR');
      expect(errBody.field).toBeDefined();

      // RUL-008 AC2: an order that names a criterion twice is refused, so the server never ranks by an order the screen cannot show
      const repeatRes = await app.request('/api/tournament', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-settings-repeat' },
        body: JSON.stringify({ settings: { tiebreakOrder: ['set_diff', 'set_diff', 'matches_won'] } }),
      });
      expect(repeatRes.status).toBe(400);
      expect(((await repeatRes.json()) as { code: string }).code).toBe('VALIDATION_ERROR');

      // Idempotency replay (PLT-001 AC2)
      const idemRes = await app.request('/api/tournament', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-request-id': 'req-settings-1',
        },
        body: JSON.stringify({
          settings: {
            standingsPoints: {
              winPoints: 2,
              playedLossPoints: 1,
              walkoverLossPoints: 0,
            },
          },
        }),
      });
      expect(idemRes.status).toBe(200);
      expect(idemRes.headers.get('x-idempotent-replay')).toBe('true');
    } finally {
      await cleanup();
    }
  });
});
