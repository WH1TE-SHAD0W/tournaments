import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHmac } from 'node:crypto';
import { Hono } from 'hono';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createRefereeAuthRoutes } from '../auth.js';
import { updateTournamentDetails, hashPin } from '../../tournament/service.js';
import { registerErrorHandlers } from '../../../lib/errors.js';

const SECRET = 'test-secret-not-real-referee-0123456789';
const OTHER = 'test-secret-not-real-other-9876543210ab';
// The text that used to be built into the code. It is public, so a cookie signed with it must never be accepted.
const OLD_FALLBACK = 'tournaments-referee-secret-key';

function cookieFor(secret: string, pinVersion = 1, exp = Date.now() + 60_000): string {
  const value = JSON.stringify({ pinVersion, exp });
  const hmac = createHmac('sha256', secret).update(value).digest('hex');
  return `referee_session=${encodeURIComponent(`${value}.${hmac}`)}`;
}

describe('Referee session signing secret (SCO-001, PLT-008 AC4)', () => {
  let saved: string | undefined;
  beforeEach(() => {
    saved = process.env.REFEREE_COOKIE_SECRET;
    process.env.REFEREE_COOKIE_SECRET = SECRET;
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.REFEREE_COOKIE_SECRET;
    else process.env.REFEREE_COOKIE_SECRET = saved;
  });

  async function setup() {
    const t = await createTestDatabase();
    await updateTournamentDetails(
      t.db,
      { refereePinHash: await hashPin('1234'), pinVersion: 1 },
      'admin@example.test',
    );
    const app = new Hono().route('/api/referee', createRefereeAuthRoutes(t.db));
    registerErrorHandlers(app);
    const session = (cookie: string) =>
      app.request('/api/referee/session', { headers: { cookie } });
    return { t, app, session };
  }

  it('SCO-001 AC1: a session signed with REFEREE_COOKIE_SECRET is accepted, one signed with another secret or the old built-in text is refused', async () => {
    const { t, session } = await setup();
    try {
      expect((await session(cookieFor(SECRET))).status).toBe(200);
      expect((await session(cookieFor(OTHER))).status).toBe(401);
      expect((await session(cookieFor(OLD_FALLBACK))).status).toBe(401);
    } finally {
      await t.cleanup();
    }
  });

  it('SCO-001 AC1: sign-in signs with REFEREE_COOKIE_SECRET, so a changed secret ends the session', async () => {
    const { t, app, session } = await setup();
    try {
      const res = await app.request('/api/referee/signin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '1234' }),
      });
      expect(res.status).toBe(200);
      const cookie = (res.headers.get('set-cookie') ?? '').split(';')[0];
      expect((await session(cookie)).status).toBe(200);
      process.env.REFEREE_COOKIE_SECRET = OTHER;
      expect((await session(cookie)).status).toBe(401);
    } finally {
      await t.cleanup();
    }
  });
});
