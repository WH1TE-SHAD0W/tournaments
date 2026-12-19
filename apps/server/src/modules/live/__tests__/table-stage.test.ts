import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { createTestDatabase } from '../../../lib/test-db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { createPublicRoutes } from '../../public/routes.js';
import { expectPublicResponse } from '../../public/__tests__/public-fields.js';
import { publicTablesSchema } from '../../public/schemas.js';
import { publicTableSnapshotSchema } from '../snapshot-schema.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../../divisions/schema.js';
import { groups } from '../../divisions/group-schema.js';
import { tables } from '../../tables/schema.js';
import { players } from '../../registration/schema.js';
import { matches } from '../../scoring/schema.js';
import { liveMatchStates } from '../../scoring/live-schema.js';
import { readAdminTablesBoard } from '../tables-snapshot.js';
import type { PublicTableSnapshot } from '../snapshot-schema.js';

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];

const NAMES = ['Jozef Horváth', 'Mária Nováková', 'Ján Kováč', 'Zuzana Kováčová'];
const IDS = NAMES.map(() => randomUUID());
const pid = (i: number) => IDS[i]!;

function appFor(db: Db) {
  const app = new Hono().route('/api/public', createPublicRoutes(db));
  registerErrorHandlers(app);
  return app;
}

/**
 * Division d-g plays groups: t1 has a group B match in play and a group A match queued. Division d-p plays a bracket of
 * 16 (rounds 1..4) and a third-place match: t2 has the quarterfinal in play, then the semifinal, the final, the
 * third-place match and a round-1 match queued. t3 has a tie decider (no group) and a play-in (round 0) queued.
 */
async function seed(db: Db) {
  await db.insert(tournaments).values({ id: 'current', name: 'Rally', date: '2026-12-29', venue: 'Bratislava', refereePinHash: 'x' });
  await db.insert(divisions).values([
    { id: 'd-g', tournamentId: 'current', name: 'Muži' },
    { id: 'd-p', tournamentId: 'current', name: 'Ženy' },
  ]);
  await db.insert(tables).values([
    { id: 't1', tournamentId: 'current', label: '1', status: 'in_play' },
    { id: 't2', tournamentId: 'current', label: '2', status: 'in_play' },
    { id: 't3', tournamentId: 'current', label: '3' },
  ]);
  await db.insert(groups).values([
    { id: 'g-a', divisionId: 'd-g', name: 'A' },
    { id: 'g-b', divisionId: 'd-g', name: 'B' },
  ]);
  await db.insert(players).values(
    NAMES.map((name, i) => ({ tournamentId: 'current', id: pid(i), name, age: 15, sex: 'F', phone: '+421900111222', email: 'private@example.test', personalTokenHash: 'token-hash-secret' })),
  );
  const pair = { playerAId: pid(0), playerBId: pid(1) };
  await db.insert(matches).values([
    { id: 'g-live', divisionId: 'd-g', groupId: 'g-b', stage: 'group', round: 1, ...pair, tableId: 't1', queuePosition: 1, status: 'in_play' },
    { id: 'g-next', divisionId: 'd-g', groupId: 'g-a', stage: 'group', round: 2, ...pair, tableId: 't1', queuePosition: 2, status: 'scheduled' },
    { id: 'p-qf', divisionId: 'd-p', stage: 'playoff', round: 2, ...pair, tableId: 't2', queuePosition: 1, status: 'in_play' },
    { id: 'p-sf', divisionId: 'd-p', stage: 'playoff', round: 3, ...pair, tableId: 't2', queuePosition: 2, status: 'scheduled', nextMatchId: 'p-f', nextMatchSlot: 'A', loserNextMatchId: 'p-3rd', loserNextMatchSlot: 'A' },
    { id: 'p-f', divisionId: 'd-p', stage: 'playoff', round: 4, ...pair, tableId: 't2', queuePosition: 3, status: 'scheduled' },
    { id: 'p-3rd', divisionId: 'd-p', stage: 'playoff', round: 4, ...pair, tableId: 't2', queuePosition: 4, status: 'scheduled' },
    { id: 'p-r16', divisionId: 'd-p', stage: 'playoff', round: 1, ...pair, tableId: 't2', queuePosition: 5, status: 'scheduled' },
    { id: 'p-done', divisionId: 'd-p', stage: 'playoff', round: 1, ...pair, tableId: null, status: 'completed' },
    { id: 'x-dec', divisionId: 'd-g', stage: 'decider', round: 1, ...pair, tableId: 't3', queuePosition: 1, status: 'scheduled' },
    { id: 'p-in', divisionId: 'd-p', stage: 'playoff', round: 0, ...pair, tableId: 't3', queuePosition: 2, status: 'scheduled' },
  ]);
  await db.insert(liveMatchStates).values([
    { matchId: 'g-live', currentSet: 1, pointsA: 3, pointsB: 1, firstServer: 'A' },
    { matchId: 'p-qf', currentSet: 1, pointsA: 0, pointsB: 0, firstServer: 'A' },
  ]);
}

describe('DSH-007 item 2 (#1102): the stage line of each table match', () => {
  it('DSH-007 item 2: a group match carries its group (id and name); a playoff match its round code; codes only, public fields only', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const app = appFor(db);
      const res = await app.request('/api/public/tables');
      expect(res.status).toBe(200);
      const body = (await res.json()) as { tables: PublicTableSnapshot[] };
      expectPublicResponse(body, publicTablesSchema);
      const by = new Map(body.tables.map((t) => [t.id, t]));

      // Item 2: the group, for the match in play and for the queued game.
      expect(by.get('t1')!.current!.stage).toEqual({ kind: 'group', groupId: 'g-b', groupName: 'B' });
      expect(by.get('t1')!.queue[0]!.stage).toEqual({ kind: 'group', groupId: 'g-a', groupName: 'A' });

      // Item 2: the round named from the bracket size (16: rounds 1..4), the third-place match on its own.
      expect(by.get('t2')!.current!.stage).toEqual({ kind: 'playoff', round: 'quarter', number: 2 });
      expect(by.get('t2')!.queue.map((q) => q.stage)).toEqual([
        { kind: 'playoff', round: 'semi', number: 3 },
        { kind: 'playoff', round: 'final', number: 4 },
        { kind: 'playoff', round: 'thirdPlace', number: 4 },
        { kind: 'playoff', round: 'eighth', number: 1 },
      ]);

      // A tie decider names only its kind; round 0 is the play-in.
      expect(by.get('t3')!.queue.map((q) => q.stage)).toEqual([{ kind: 'decider' }, { kind: 'playoff', round: 'playIn', number: 0 }]);

      // The single table route answers the same stage line.
      const one = (await (await app.request('/api/public/tables/t2')).json()) as PublicTableSnapshot;
      expectPublicResponse(one, publicTableSnapshotSchema);
      expect(one.current!.stage).toEqual(by.get('t2')!.current!.stage);

      // No prose, no sex or age, no contact details.
      const text = JSON.stringify(body);
      for (const word of ['Skupina', 'finále', 'Semifinále', 'private@example.test', '+421900111222', 'token-hash-secret', '"sex"', '"age"']) {
        expect(text).not.toContain(word);
      }
    } finally {
      await cleanup();
    }
  });

  it('DSH-007 item 2: the admin board keeps its shape without the stage line', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const board = await readAdminTablesBoard(db, undefined, 'current');
      const t2 = board.tables.find((t) => t.id === 't2')!;
      expect(t2.current).not.toHaveProperty('stage');
      expect(t2.queue[0]).not.toHaveProperty('stage');
    } finally {
      await cleanup();
    }
  });
});
