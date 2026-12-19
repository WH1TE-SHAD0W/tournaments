import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import { randomUUID } from 'node:crypto';
import type { Db } from '../../../lib/db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { hashPin, updateTournamentDetails } from '../../tournament/service.js';
import { eq } from 'drizzle-orm';
import { theTournamentId } from '../../../lib/test-tournament.js';
import { createApp } from '../../../app.js';
import { auditEntries } from '../../audit/schema.js';
import { divisions } from '../../divisions/schema.js';
import { players } from '../../registration/schema.js';
import { tables } from '../../tables/schema.js';
import { tournaments } from '../../tournament/schema.js';
import { games, issueFlags, matches } from '../schema.js';
import { liveMatchStates } from '../live-schema.js';
import { createRefereeAuthRoutes } from '../auth.js';
import { createAdminMatchRoutes } from '../routes.js';
import { createRefereeFlagRoutes } from '../../issue-flags/routes.js';

const PIN = '123456';

/** PLT-001 item 1 (#1191): the referee PIN sign-in and the flag route read only the zod-validated body. */
describe('PLT-001 AC1: referee routes read only validated input', () => {
  let db: Db;
  let cleanup: () => Promise<void>;
  let app: Hono;
  let n = 0;

  beforeAll(async () => {
    ({ db, cleanup } = await createTestDatabase());
    await updateTournamentDetails(db, { refereePinHash: await hashPin(PIN), pinVersion: 1 }, 'admin@tournaments.sk');
    app = registerErrorHandlers(
      new Hono().route('/api/referee', createRefereeAuthRoutes(db, { slowDownMs: 0 })).route('/api/flags', createRefereeFlagRoutes(db)),
    );
  }, 60000);

  afterAll(async () => {
    await cleanup();
  });

  const signIn = (body: string, contentType = 'application/json') =>
    app.request('/api/referee/signin', {
      method: 'POST',
      headers: { 'content-type': contentType, 'X-Forwarded-For': '192.168.50.30', 'X-Device-Id': 'phone-validated-input' },
      body,
    });

  const expectInvalid = async (res: Response, field?: string) => {
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code: string; field?: string };
    expect(body.code).toBe('VALIDATION_ERROR');
    if (field !== undefined) expect(body.field).toBe(field);
  };

  it('PLT-001 AC1, SCO-001 AC3: a missing, empty, non-text, malformed or form-encoded PIN is 400 and uses up no attempt', async () => {
    for (let i = 0; i < 2; i += 1) {
      await expectInvalid(await signIn(JSON.stringify({})), 'pin');
      await expectInvalid(await signIn(JSON.stringify({ pin: '' })), 'pin');
      await expectInvalid(await signIn(JSON.stringify({ pin: 123456 })), 'pin');
      await expectInvalid(await signIn('{"pin":'));
      // Form-encoded: it passed as a form and then answered 500 when the route read JSON; now 400.
      await expectInvalid(await signIn(new URLSearchParams({ pin: PIN }).toString(), 'application/x-www-form-urlencoded'));
    }
    // Ten invalid requests from one phone, more than the 5 wrong PINs allowed: none counted, the right PIN signs in.
    expect((await signIn(JSON.stringify({ pin: '000000' }))).status).toBe(401);
    expect((await signIn(JSON.stringify({ pin: PIN }))).status).toBe(200);
  });

  it('PLT-001 AC1: raising a flag with an invalid or malformed body is 400 and saves no flag', async () => {
    const flag = (body: string) =>
      app.request(`/api/flags/${randomUUID()}/flag`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-request-id': `fl-${++n}` }, body });
    await expectInvalid(await flag(JSON.stringify({ kind: 'not-a-kind', refereeName: 'Dušan Kollár', deviceId: 'phone-a' })), 'kind');
    await expectInvalid(await flag('{"kind":'));
    expect(await db.select().from(issueFlags)).toHaveLength(0);
  });
});

/**
 * PLT-001 item 1 (#1191): the referee match routes (start, tap, timeout start and the others) and the admin match
 * routes (takeover, edit) read only the zod-validated body; an invalid, malformed or form body is 400 and changes
 * nothing on the match, its live row, its sets, its table's event sequence or the audit log.
 */
describe('PLT-001 AC1: referee and admin match routes read only validated input', () => {
  let db: Db;
  let cleanup: () => Promise<void>;
  let app: ReturnType<typeof createApp>;
  let adminApp: Hono;
  let cookie: string;
  let id: string;

  beforeAll(async () => {
    ({ db, cleanup } = await createTestDatabase());
    await updateTournamentDetails(db, { refereePinHash: await hashPin(PIN), pinVersion: 1 }, 'admin@tournaments.sk');
    app = createApp({ db, staticDir: '/nonexistent-static-dir' });
    const signin = await app.request('/api/referee/signin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '192.168.50.31' },
      body: JSON.stringify({ pin: PIN }),
    });
    expect(signin.status).toBe(200);
    cookie = signin.headers.get('set-cookie')!.split(';')[0]!;
    const [t] = await db.select().from(tournaments).limit(1);
    await db.insert(divisions).values({ id: 'div-a', tournamentId: t!.id, name: 'Muži', stage: 'group_stage' });
    await db.insert(tables).values({ id: 't1', tournamentId: t!.id, label: '1', status: 'in_play' });
    const ps = await db.insert(players).values(
      ['Jozef Horváth', 'Peter Novák'].map((name, i) => ({ tournamentId: theTournamentId, name, age: 30, sex: 'M', email: `vi${i}@example.test`, personalTokenHash: `test-hash-not-real-vi-${i}` })),
    ).returning();
    id = randomUUID();
    await db.insert(matches).values({
      id, divisionId: 'div-a', round: 1, playerAId: ps[0]!.id, playerBId: ps[1]!.id, tableId: 't1', status: 'in_play',
      bestOf: 3, refereeName: 'Dušan Kollár', lockDeviceId: 'device-1', lockExpiry: new Date(Date.now() + 10 * 60_000),
    });
    await db.insert(liveMatchStates).values({ matchId: id, currentSet: 1, firstServer: 'A' });
    await db.insert(games).values({ id: randomUUID(), matchId: id, index: 1, startedAt: new Date() });
    const admin = async (c: { set: (k: string, v: unknown) => void }, next: () => Promise<void>) => {
      c.set('user', { email: 'admin1@example.test' });
      await next();
    };
    adminApp = registerErrorHandlers(new Hono().use('*', admin as never).route('/api/admin/matches', createAdminMatchRoutes(db)));
  }, 60000);

  afterAll(async () => {
    await cleanup();
  });

  const referee = (path: string, body: string, contentType = 'application/json') =>
    app.request(`/api/referee/matches/${id}${path}`, {
      method: 'POST',
      headers: { 'content-type': contentType, cookie, 'x-request-id': randomUUID() },
      body,
    });

  const asAdmin = (path: string, body: string, contentType = 'application/json') =>
    adminApp.request(`/api/admin/matches/${id}${path}`, {
      method: 'POST',
      headers: { 'content-type': contentType, 'x-request-id': randomUUID() },
      body,
    });

  const expectInvalid = async (res: Response, field?: string) => {
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code: string; field?: string };
    expect(body.code).toBe('VALIDATION_ERROR');
    if (field !== undefined) expect(body.field).toBe(field);
  };

  const written = async () => ({
    match: (await db.select().from(matches).where(eq(matches.id, id)))[0],
    live: (await db.select().from(liveMatchStates).where(eq(liveMatchStates.matchId, id)))[0],
    games: await db.select().from(games).where(eq(games.matchId, id)),
    tableSeq: (await db.select().from(tables).where(eq(tables.id, 't1')))[0]!.eventSeq,
    audit: (await db.select().from(auditEntries)).length,
  });

  const form = (fields: Record<string, string>) => new URLSearchParams(fields).toString();
  const FORM = 'application/x-www-form-urlencoded';

  it('PLT-001 AC1, SCO-005: a tap with a missing or wrong-type field, malformed JSON or a form body is 400 and scores nothing', async () => {
    const before = await written();
    await expectInvalid(await referee('/tap', JSON.stringify({ version: 1, seq: 1, deviceId: 'device-1' })), 'player');
    await expectInvalid(await referee('/tap', JSON.stringify({ version: '1', seq: 1, player: 'A', deviceId: 'device-1' })), 'version');
    await expectInvalid(await referee('/tap', JSON.stringify({ version: 1, seq: 0, player: 'A', deviceId: 'device-1' })), 'seq');
    await expectInvalid(await referee('/tap', JSON.stringify({ version: 1, seq: 1, player: 'C', deviceId: 'device-1' })), 'player');
    await expectInvalid(await referee('/tap', JSON.stringify({ version: 1, seq: 1, player: 'A', deviceId: '  ' })), 'deviceId');
    await expectInvalid(await referee('/tap', '{"version":1,'));
    await expectInvalid(await referee('/tap', form({ version: '1', seq: '1', player: 'A', deviceId: 'device-1' }), FORM));
    expect(await written()).toEqual(before);
  });

  it('PLT-001 AC1, SCO-003: a start with a missing or wrong-type field, malformed JSON or a form body is 400 and starts nothing', async () => {
    const before = await written();
    await expectInvalid(await referee('/start', JSON.stringify({ version: 1, firstServer: 'A', deviceId: 'device-1' })), 'refereeName');
    await expectInvalid(await referee('/start', JSON.stringify({ version: 1, refereeName: 'Dušan Kollár', firstServer: 'X', deviceId: 'device-1' })), 'firstServer');
    await expectInvalid(await referee('/start', JSON.stringify({ version: 1, refereeName: 'D'.repeat(41), firstServer: 'A', deviceId: 'device-1' })), 'refereeName');
    await expectInvalid(await referee('/start', JSON.stringify({ version: 1, refereeName: 'Dušan Kollár', firstServer: 'A', startLeft: 'C', deviceId: 'device-1' })), 'startLeft');
    await expectInvalid(await referee('/start', '{'));
    await expectInvalid(await referee('/start', form({ version: '1', refereeName: 'Dušan Kollár', firstServer: 'A', deviceId: 'device-1' }), FORM));
    expect(await written()).toEqual(before);
  });

  it('PLT-001 AC1, SCO-009: a timeout start with a missing or wrong-type field, malformed JSON or a form body is 400 and starts no timeout', async () => {
    const before = await written();
    await expectInvalid(await referee('/timeout/start', JSON.stringify({ version: 1, seq: 1, deviceId: 'device-1' })), 'player');
    await expectInvalid(await referee('/timeout/start', JSON.stringify({ version: 1, seq: 'one', player: 'A', deviceId: 'device-1' })), 'seq');
    await expectInvalid(await referee('/timeout/start', '{"player":"A"'));
    await expectInvalid(await referee('/timeout/start', form({ version: '1', seq: '1', player: 'A', deviceId: 'device-1' }), FORM));
    // The cancel and remove share the schemas: the same answers.
    await expectInvalid(await referee('/timeout/cancel', JSON.stringify({ version: 1, deviceId: 'device-1' })), 'seq');
    await expectInvalid(await referee('/timeout/remove', form({ version: '1', seq: '1', player: 'A', deviceId: 'device-1' }), FORM));
    expect(await written()).toEqual(before);
  });

  it('PLT-001 AC1, SCO-004, SCO-008: the other referee writes (undo, takeover, confirm set, finish) with an invalid, malformed or form body are 400 and change nothing', async () => {
    const before = await written();
    await expectInvalid(await referee('/undo', JSON.stringify({})));
    await expectInvalid(await referee('/undo', '{'));
    await expectInvalid(await referee('/takeover', JSON.stringify({ version: 1, refereeName: 'Dušan Kollár', confirmed: 'yes', deviceId: 'device-2' })), 'confirmed');
    await expectInvalid(await referee('/takeover', form({ version: '1', refereeName: 'Dušan Kollár', confirmed: 'true', deviceId: 'device-2' }), FORM));
    await expectInvalid(await referee('/confirm-set', '{"version":'));
    await expectInvalid(await referee('/finish', form({ version: '1' }), FORM));
    expect(await written()).toEqual(before);
  });

  it('PLT-001 AC1, SCO-004 AC3: an admin takeover with a missing or wrong-type field, malformed JSON or a form body is 400 and moves no lock', async () => {
    const before = await written();
    await expectInvalid(await asAdmin('/takeover', JSON.stringify({ version: 1 })), 'deviceId');
    await expectInvalid(await asAdmin('/takeover', JSON.stringify({ version: 0, deviceId: 'admin-device' })), 'version');
    await expectInvalid(await asAdmin('/takeover', '{"version":1,'));
    await expectInvalid(await asAdmin('/takeover', form({ version: '1', deviceId: 'admin-device' }), FORM));
    expect(await written()).toEqual(before);
  });

  it('PLT-001 AC1, ADM-006: an admin edit or its preview with a missing or wrong-type field, malformed JSON or a form body is 400, changes no result and writes no audit entry', async () => {
    const before = await written();
    await expectInvalid(await asAdmin('/edit', JSON.stringify({ version: 1, status: 'completed' })), 'sets');
    await expectInvalid(await asAdmin('/edit', JSON.stringify({ version: 1, status: 'abandoned', sets: [] })), 'status');
    await expectInvalid(await asAdmin('/edit', JSON.stringify({ version: 1, status: 'completed', sets: 'none' })), 'sets');
    await expectInvalid(await asAdmin('/edit', JSON.stringify({ version: 1, status: 'completed', winner: 'A', sets: [], confirm: 'yes' })), 'confirm');
    await expectInvalid(await asAdmin('/edit', '{"version":1,"status":'));
    await expectInvalid(await asAdmin('/edit', form({ version: '1', status: 'completed', sets: '' }), FORM));
    await expectInvalid(await asAdmin('/edit/preview', JSON.stringify({ version: 1 })));
    await expectInvalid(await asAdmin('/edit/preview', '{'));
    expect(await written()).toEqual(before);
  });

  it('PLT-001 AC1, SCO-005: a valid tap from the same session still scores (the 400s above were the input, not the session)', async () => {
    const res = await referee('/tap', JSON.stringify({ version: 1, seq: 1, player: 'A', deviceId: 'device-1' }));
    expect(res.status).toBe(200);
    expect((await written()).live!.pointsA).toBe(1);
  });
});
