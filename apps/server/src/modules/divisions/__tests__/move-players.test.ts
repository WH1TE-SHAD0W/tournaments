import { describe, it, expect } from 'vitest';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../schema.js';
import { players } from '../../registration/schema.js';
import { groups } from '../group-schema.js';
import { matches } from '../../scoring/schema.js';
import { createDivisionsRoutes } from '../routes.js';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';

describe('DIV-003 & PLT-001: Move players between divisions', () => {
  it('DIV-003 AC1 & PLT-001: Move single player between divisions before group lock', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const mockAdminAuth = async (_c: unknown, next: () => Promise<Response | void>) => next();
      const app = registerErrorHandlers(
        new Hono().route('/api/divisions', createDivisionsRoutes(db, mockAdminAuth))
      );
      const adminCookie = 'better-auth.session_token=test-admin-token';

      await db.insert(tournaments).values({
        id: 'current',
        name: 'Slovenský pohár',
        date: '2026-12-29',
        venue: 'Bratislava',
        refereePinHash: 'dummy-hash',
      });

      const divAId = randomUUID();
      const divBId = randomUUID();

      await db.insert(divisions).values([
        { id: divAId, tournamentId: 'current', name: 'Division A' },
        { id: divBId, tournamentId: 'current', name: 'Division B' },
      ]);

      const playerId = randomUUID();
      await db.insert(players).values({
        id: playerId,
        name: 'Ján Novák',
        age: 25,
        sex: 'male',
        divisionId: divAId,
        status: 'active',
        source: 'admin',
        personalTokenHash: 'dummy-hash',
      });

      const res = await app.request('/api/divisions/move-players', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: adminCookie,
          'x-request-id': 'req-move-1',
        },
        body: JSON.stringify({
          playerId,
          targetDivisionId: divBId,
        }),
      });

      expect(res.status).toBe(200);
      const json = (await res.json()) as { movedCount: number };
      expect(json.movedCount).toBe(1);

      const [updatedPlayer] = await db.select().from(players).where(eq(players.id, playerId)).limit(1);
      expect(updatedPlayer.divisionId).toBe(divBId);
    } finally {
      await cleanup();
    }
  });

  it('DIV-003 AC2 & PLT-001: After groups lock, moving a player who has played a match is rejected with 409', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const mockAdminAuth = async (_c: unknown, next: () => Promise<Response | void>) => next();
      const app = registerErrorHandlers(
        new Hono().route('/api/divisions', createDivisionsRoutes(db, mockAdminAuth))
      );
      const adminCookie = 'better-auth.session_token=test-admin-token';

      await db.insert(tournaments).values({
        id: 'current',
        name: 'Slovenský pohár',
        date: '2026-12-29',
        venue: 'Bratislava',
        refereePinHash: 'dummy-hash',
      });

      const divAId = randomUUID();
      const divBId = randomUUID();

      await db.insert(divisions).values([
        { id: divAId, tournamentId: 'current', name: 'Division A' },
        { id: divBId, tournamentId: 'current', name: 'Division B' },
      ]);

      const player1Id = randomUUID();
      const player2Id = randomUUID();
      const player3Id = randomUUID();
      await db.insert(players).values([
        { id: player1Id, name: 'Peter Hraško', age: 25, sex: 'male', divisionId: divAId, status: 'active', source: 'admin', personalTokenHash: 'hash-1' },
        { id: player2Id, name: 'Marek Malý', age: 26, sex: 'male', divisionId: divAId, status: 'active', source: 'admin', personalTokenHash: 'hash-2' },
        { id: player3Id, name: 'Ivan Nehratý', age: 27, sex: 'male', divisionId: divAId, status: 'active', source: 'admin', personalTokenHash: 'hash-3' },
      ]);

      const groupId = randomUUID();
      await db.insert(groups).values({
        id: groupId,
        divisionId: divAId,
        name: 'Group 1',
        locked: true,
      });

      const matchId = randomUUID();
      await db.insert(matches).values({
        id: matchId,
        divisionId: divAId,
        groupId,
        stage: 'group',
        round: 1,
        playerAId: player1Id,
        playerBId: player2Id,
        status: 'completed',
        winnerId: player1Id,
      });

      // player1Id has played a match -> expect 409
      const res1 = await app.request('/api/divisions/move-players', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: adminCookie,
          'x-request-id': 'req-move-2',
        },
        body: JSON.stringify({
          playerId: player1Id,
          targetDivisionId: divBId,
        }),
      });

      expect(res1.status).toBe(409);
      const errJson = (await res1.json()) as { code: string };
      expect(errJson.code).toBe('MATCH_LOCKED');

      // player3Id has NOT played any match -> expect 200
      const res2 = await app.request('/api/divisions/move-players', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: adminCookie,
          'x-request-id': 'req-move-3',
        },
        body: JSON.stringify({
          playerId: player3Id,
          targetDivisionId: divBId,
        }),
      });

      expect(res2.status).toBe(200);
      const successJson = (await res2.json()) as { movedCount: number };
      expect(successJson.movedCount).toBe(1);
    } finally {
      await cleanup();
    }
  });

  it('DIV-003 AC3 & PLT-001: Bulk move players between divisions', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const mockAdminAuth = async (_c: unknown, next: () => Promise<Response | void>) => next();
      const app = registerErrorHandlers(
        new Hono().route('/api/divisions', createDivisionsRoutes(db, mockAdminAuth))
      );
      const adminCookie = 'better-auth.session_token=test-admin-token';

      await db.insert(tournaments).values({
        id: 'current',
        name: 'Slovenský pohár',
        date: '2026-12-29',
        venue: 'Bratislava',
        refereePinHash: 'dummy-hash',
      });

      const divAId = randomUUID();
      const divBId = randomUUID();

      await db.insert(divisions).values([
        { id: divAId, tournamentId: 'current', name: 'Division A' },
        { id: divBId, tournamentId: 'current', name: 'Division B' },
      ]);

      const p1Id = randomUUID();
      const p2Id = randomUUID();
      await db.insert(players).values([
        { id: p1Id, name: 'Hráč Jedna', age: 20, sex: 'male', divisionId: divAId, status: 'active', source: 'admin', personalTokenHash: 'hash-p1' },
        { id: p2Id, name: 'Hráč Dva', age: 22, sex: 'male', divisionId: divAId, status: 'active', source: 'admin', personalTokenHash: 'hash-p2' },
      ]);

      const res = await app.request('/api/divisions/move-players', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: adminCookie,
          'x-request-id': 'req-move-bulk',
        },
        body: JSON.stringify({
          playerIds: [p1Id, p2Id],
          targetDivisionId: divBId,
        }),
      });

      expect(res.status).toBe(200);
      const json = (await res.json()) as { movedCount: number };
      expect(json.movedCount).toBe(2);

      const updated = await db.select().from(players).where(eq(players.divisionId, divBId));
      expect(updated.length).toBe(2);
    } finally {
      await cleanup();
    }
  });
});
