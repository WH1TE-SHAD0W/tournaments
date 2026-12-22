import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../app.js';
import type { Db } from '../../../lib/db.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { refreshments } from '../../buffet/schema.js';
import { confirmRefreshment, undoRefreshment } from '../../buffet/service.js';
import { players } from '../../registration/schema.js';
import { hashPersonalToken } from '../../registration/service.js';
import { tournaments } from '../../tournament/schema.js';
import { publicPlayerPageSchema, type PublicPlayerPage } from '../schemas.js';
import { expectPublicResponse } from './public-fields.js';

/** SPN-009 items 1 to 3 (#1391): the personal-link answer carries the time of the player's latest serving. */
describe('SPN-009: the latest serving on the personal-link page', () => {
  let db: Db;
  let cleanup: () => Promise<void>;
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    ({ db, cleanup } = await createTestDatabase());
    app = createApp({ db });
    await db.insert(tournaments).values({ id: 'current', name: 'Slovenský pohár 2026', date: '2026-12-29', venue: 'Bratislava', refereePinHash: 'dummyhash' });
  });
  afterAll(() => cleanup());

  async function addPlayer(name: string) {
    const token = `test-token-not-real-${randomUUID()}`;
    const [row] = await db.insert(players).values({ tournamentId: 'current', name, age: 31, sex: 'F', personalTokenHash: hashPersonalToken(token), status: 'active' }).returning();
    /** What both addresses of the page answer (REG-003 item 5); they must agree. */
    const latest = async () => {
      const seen: (string | null)[] = [];
      for (const url of ['/api/player', '/api/public/t/current/player']) {
        const res = await app.request(`${url}?token=${token}`);
        expect(res.status).toBe(200);
        expect(res.headers.get('cache-control')).toBe('no-store');
        const body = (await res.json()) as PublicPlayerPage;
        expectPublicResponse(body, publicPlayerPageSchema);
        seen.push(body.latestServingAt);
      }
      expect(seen[0]).toBe(seen[1]);
      return seen[0];
    };
    return { id: row!.id, latest };
  }

  it('SPN-009 AC1: null without a serving, else the newest received_at, whatever the order the rows were added in', async () => {
    const { id, latest } = await addPlayer('Mária Kováčová');
    expect(await latest()).toBeNull();
    for (const [at, expected] of [
      ['2026-12-29T11:00:00.123Z', '2026-12-29T11:00:00.123Z'],
      ['2026-12-29T13:30:00.456Z', '2026-12-29T13:30:00.456Z'],
      ['2026-12-29T12:00:00.000Z', '2026-12-29T13:30:00.456Z'],
    ] as const) {
      await db.insert(refreshments).values({ tournamentId: 'current', playerId: id, receivedAt: new Date(at) });
      expect(await latest()).toBe(expected);
    }
  });

  it('SPN-009 AC1, AC3: a confirm on the buffet page shows on the next answer; an undo returns to the serving that remains, then to null', async () => {
    const { id, latest } = await addPlayer('Lucia Szabová');
    const first = await confirmRefreshment(db, 'current', id, 'buffet: Eva');
    expect(await latest()).toBe(first.receivedAt);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = await confirmRefreshment(db, 'current', id, 'buffet: Eva');
    expect(second.receivedAt).not.toBe(first.receivedAt);
    expect(await latest()).toBe(second.receivedAt);
    await undoRefreshment(db, 'current', id, 'buffet: Eva');
    expect(await latest()).toBe(first.receivedAt);
    await undoRefreshment(db, 'current', id, 'buffet: Eva');
    expect(await latest()).toBeNull();
  });

  it('SPN-009 AC2: another player’s page does not show it, and an unknown token stays 404', async () => {
    const [served, other] = [await addPlayer('Jozef Horváth'), await addPlayer('Peter Novák')];
    await confirmRefreshment(db, 'current', served.id, 'buffet: Eva');
    expect(await served.latest()).not.toBeNull();
    expect(await other.latest()).toBeNull();
    expect((await app.request('/api/player?token=test-token-not-real-unknown')).status).toBe(404);
  });
});
