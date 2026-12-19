import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { tournaments } from '../../tournament/schema.js';
import { createTournamentRoutes } from '../../tournament/routes.js';
import { createDivisionsRoutes } from '../routes.js';
import { auditEntries } from '../../audit/schema.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { Hono } from 'hono';

describe('DIV-010 & PLT-001: Match formats per stage/round and division overrides', () => {
  it('DIV-010 AC1 & PLT-001: should set tournament match formats for group stage and playoff rounds with validation, idempotency, and audit', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const tournamentId = 'current';
      await db.insert(tournaments).values({
        id: tournamentId,
        name: 'Slovak Open 2026',
        date: '2026-12-29',
        venue: 'Bratislava',
        status: 'Draft',
        refereePinHash: 'dummyhash',
      });

      const app = registerErrorHandlers(
        new Hono()
          .route('/api/tournament', createTournamentRoutes(db))
      );

      // PATCH tournament settings with valid match formats (DIV-010 AC1)
      const patchRes = await app.request('/api/tournament', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-request-id': 'req-fmt-1',
        },
        body: JSON.stringify({
          settings: {
            matchFormats: {
              group: 5,
              playoffRows: {
                semiFinal: 5,
                final: 7,
              },
            },
          },
        }),
      });
      expect(patchRes.status).toBe(200);
      const body = (await patchRes.json()) as { settings: { matchFormats: { group: number; playoffRows: Record<string, number> } } };
      expect(body.settings.matchFormats.group).toBe(5);
      expect(body.settings.matchFormats.playoffRows).toEqual({ semiFinal: 5, final: 7 });

      // Verify audit entry recorded (PLT-001 / ADM-005)
      const audits = await db.select().from(auditEntries);
      expect(audits.some((a) => a.what === 'tournament.update')).toBe(true);

      // Invalid match format (e.g. best of 4) should return 400 VALIDATION_ERROR with field (PLT-001 AC1)
      const invalidRes = await app.request('/api/tournament', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-request-id': 'req-fmt-invalid',
        },
        body: JSON.stringify({
          settings: {
            matchFormats: {
              group: 4,
            },
          },
        }),
      });
      expect(invalidRes.status).toBe(400);
      const errBody = (await invalidRes.json()) as { code: string; field?: string };
      expect(errBody.code).toBe('VALIDATION_ERROR');
      expect(errBody.field).toBeDefined();

      // DIV-010 AC4: only the five playoff rows are keys; an unknown row or the old per-round key is refused
      for (const [index, matchFormats] of [{ playoffRows: { quarterFinal: 5 } }, { playoffRounds: { '1': 5 } }].entries()) {
        const res = await app.request('/api/tournament', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', 'x-request-id': `req-fmt-row-${index}` },
          body: JSON.stringify({ settings: { matchFormats } }),
        });
        expect(res.status).toBe(400);
      }

      // Idempotency replay (PLT-001 AC2)
      const idemRes = await app.request('/api/tournament', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-request-id': 'req-fmt-1',
        },
        body: JSON.stringify({
          settings: {
            matchFormats: {
              group: 5,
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

  it('DIV-010 AC2 & PLT-001: should allow divisions to override group or playoff round match formats via bestOfOverrides', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const tournamentId = 'current';
      await db.insert(tournaments).values({
        id: tournamentId,
        name: 'Slovak Open 2026',
        date: '2026-12-29',
        venue: 'Bratislava',
        status: 'Draft',
        refereePinHash: 'dummyhash',
      });

      const app = registerErrorHandlers(
        new Hono()
          .route('/api/divisions', createDivisionsRoutes(db))
      );

      // Create division with bestOfOverrides (DIV-010 AC2)
      const createRes = await app.request('/api/divisions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-request-id': 'req-div-fmt-1',
        },
        body: JSON.stringify({
          id: 'div-override-test',
          name: 'Elite Division',
          minAge: 18,
          maxAge: 35,
          sexRule: 'any',
          groupSize: 4,
          qualifiersCount: 2,
          bracketMode: 'byes',
          tieDecider: 'head_to_head',
          bestOfOverrides: {
            group: 7,
            playoffRows: {
              final: 7,
            },
          },
          stage: 'pool',
        }),
      });
      expect(createRes.status).toBe(201);
      const createdBody = (await createRes.json()) as { bestOfOverrides: { group: number; playoffRows: Record<string, number> } };
      expect(createdBody.bestOfOverrides.group).toBe(7);
      expect(createdBody.bestOfOverrides.playoffRows.final).toBe(7);

      // Update division bestOfOverrides via PATCH
      const patchRes = await app.request('/api/divisions/div-override-test', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-request-id': 'req-div-fmt-patch',
        },
        body: JSON.stringify({
          bestOfOverrides: {
            group: 5,
          },
        }),
      });
      expect(patchRes.status).toBe(200);
      const patchBody = (await patchRes.json()) as { bestOfOverrides: { group: number } };
      expect(patchBody.bestOfOverrides.group).toBe(5);

      // Invalid bestOfOverrides (e.g. best of 6) should return 400 VALIDATION_ERROR
      const invalidRes = await app.request('/api/divisions/div-override-test', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-request-id': 'req-div-fmt-invalid',
        },
        body: JSON.stringify({
          bestOfOverrides: {
            group: 6,
          },
        }),
      });
      expect(invalidRes.status).toBe(400);
      const errBody = (await invalidRes.json()) as { code: string; field?: string };
      expect(errBody.code).toBe('VALIDATION_ERROR');
      expect(errBody.field).toBeDefined();
    } finally {
      await cleanup();
    }
  });
});
