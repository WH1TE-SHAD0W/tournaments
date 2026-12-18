import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { tournaments } from '../../tournament/schema.js';
import { createHarness } from './web-client-harness.js';

/** The console frame's header data against the real server: the route it reads is `/api/public/tournament` (ADM-001 AC2). */
describe('ADM-001 AC2: the admin console frame against the real server', () => {
  const h = createHarness();
  beforeAll(() => h.start());
  afterEach(() => h.afterEach());
  afterAll(() => h.stop());

  it('ADM-001 AC2: there is no /api/tournament route; the header data comes from /api/public/tournament', async () => {
    expect((await h.browserFetch('/api/tournament')).status).toBe(404);
    // No tournament yet: a refusal with a code only, so the frame leaves the block out.
    const none = await h.browserFetch('/api/public/tournament');
    expect(none.status).toBe(404);
    expect(Object.keys((await none.json()) as object)).toEqual(['code']);

    await h.db.insert(tournaments).values({ id: 'current',
      name: 'Rally Open',
      date: '2026-12-29',
      venue: 'Bratislava',
      refereePinHash: 'test-pin-hash-not-real',
    });
    const found = await h.browserFetch('/api/public/tournament');
    expect(found.status).toBe(200);
    const body = (await found.json()) as { name: string; venue: string };
    expect(body.name).toBe('Rally Open');
    expect(body.venue).toBe('Bratislava');
  });
});
