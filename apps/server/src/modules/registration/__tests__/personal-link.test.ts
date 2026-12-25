import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../../app.js';
import { createLogger } from '../../../lib/logger.js';
import { createTestDatabase, type TestDatabase } from '../../../lib/test-db.js';
import { auditEntries } from '../../audit/schema.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { openStoredReply } from '../../idempotency/service.js';
import { idempotencyRequests } from '../../idempotency/schema.js';
import { getOrCreateTournament } from '../../tournament/service.js';
import { tournaments } from '../../tournament/schema.js';
import { deletePlayerData, playerVersion } from '../delete.js';
import { DELETED_TOKEN_HASH, players } from '../schema.js';
import { addPlayerByHand, executeBulkImport, hashPersonalToken, renewPersonalLink, withdrawPlayer } from '../service.js';

/** REG-007 items 8 to 12, PRV-005 item 10 (#1632), against a real Postgres. Synthetic Slovak names (docs/05-slovak.md). */
type Answer = { personalToken: string | null; tournamentId: string; player?: { id: string } };
const NAME = 'Zuzana Bieliková';

describe('REG-007: the personal link at the desk', () => {
  let t: TestDatabase;
  let app: ReturnType<typeof createApp>;
  let tid: string;
  let cookie: string;
  let lines: string[];
  let auth: ReturnType<typeof createAuth>;

  /** Signs a new account in; the role is set by hand, as the seed does. */
  const signIn = async (email: string, role: 'platform_admin' | 'organiser') => {
    const body = { email, password: `pw-${randomUUID()}` };
    await auth.api.signUpEmail({ body: { ...body, name: 'Test User' }, asResponse: false });
    await t.db.update(user).set({ role, emailVerified: true, approvalStatus: 'approved' }).where(eq(user.email, email));
    return (await auth.api.signInEmail({ body, asResponse: true })).headers.get('set-cookie') || '';
  };

  beforeEach(async () => {
    t = await createTestDatabase();
    tid = (await getOrCreateTournament(t.db)).id;
    lines = [];
    app = createApp({ db: t.db, logger: createLogger((line) => lines.push(line)) });
    auth = createAuth(t.db);
    cookie = await signIn('admin@example.test', 'platform_admin');
  });
  afterEach(async () => {
    await t.cleanup();
  });

  const post = (path: string, body?: unknown, headers: Record<string, string> = {}) =>
    app.request(`/api/admin/t/${tid}/players${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-request-id': randomUUID(), Cookie: cookie, ...headers }, ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const renew = (id: string, headers?: Record<string, string>) => post(`/${id}/personal-link`, undefined, headers);
  const open = async (token: string) => (await app.request(`/api/public/t/${tid}/player?token=${token}`)).status;
  const stored = async (id: string) => (await t.db.select().from(players).where(eq(players.id, id)))[0]!;
  const audits = () => t.db.select().from(auditEntries).where(eq(auditEntries.what, 'player.personal_link'));

  it('REG-007 AC8: adding a player answers with the token of a working link and its tournament', async () => {
    const res = await post('', { name: NAME, age: 28, sex: 'F' });
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const answer = (await res.json()) as Answer;
    expect(answer.tournamentId).toBe(tid);
    expect(answer.personalToken).toMatch(/^[0-9a-f]{32}$/);
    expect(await open(answer.personalToken!)).toBe(200);
  });

  it('REG-007 AC9, REG-003 AC2, AC4: "Nový odkaz" replaces the hash; the old link answers 404 and only the new one opens the page', async () => {
    const { player, personalToken: old } = await addPlayerByHand(t.db, { name: NAME, age: 28, sex: 'F' });
    expect(await open(old)).toBe(200);
    const before = await stored(player.id);
    const res = await renew(player.id);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const answer = (await res.json()) as Answer;
    expect(answer).toEqual({ personalToken: expect.stringMatching(/^[0-9a-f]{32}$/), tournamentId: tid });
    const after = await stored(player.id);
    expect(after.personalTokenHash === hashPersonalToken(answer.personalToken!)).toBe(true);
    expect(await open(old)).toBe(404);
    expect(await open(answer.personalToken!)).toBe(200);
    // Default: the record's version stays, and so does everything else about the player.
    expect({ ...after, personalTokenHash: '' }).toEqual({ ...before, personalTokenHash: '' });
  });

  it('REG-007 AC9: an imported player gets a working link with "Nový odkaz"', async () => {
    await executeBulkImport(t.db, 'Peter Novák, 31, M', 'admin@example.test', { tournamentId: tid });
    const [imported] = await t.db.select().from(players);
    const answer = (await (await renew(imported!.id)).json()) as Answer;
    expect(await open(answer.personalToken!)).toBe(200);
  });

  it('REG-007 AC10: works in every status, a withdrawn player too', async () => {
    for (const status of ['active', 'pending', 'waitlist'] as const) {
      const [p] = await t.db.insert(players).values({ tournamentId: tid, name: 'Ján Varga', age: 31, sex: 'M', status, personalTokenHash: `not-real-${status}` }).returning();
      expect((await renew(p!.id)).status, status).toBe(200);
    }
    const { player } = await addPlayerByHand(t.db, { name: NAME, age: 28, sex: 'F' });
    await withdrawPlayer(t.db, player.id);
    const res = await renew(player.id);
    expect(res.status).toBe(200);
    expect(await open(((await res.json()) as Answer).personalToken!)).toBe(200);
    expect((await stored(player.id)).status).toBe('withdrawn');
  });

  it('REG-007 AC10: an unknown, foreign or deleted player is 404, a bad id or no request id 400, and nothing changes', async () => {
    await t.db.insert(tournaments).values({ id: 'iny', name: 'Iný pohár', date: '2026-12-30', venue: 'Nitra', status: 'Draft', settings: '{}', refereePinHash: 'x' });
    const seed = async (tournamentId: string, personalTokenHash: string) =>
      (await t.db.insert(players).values({ tournamentId, name: 'Lucia Sokolová', age: 31, sex: 'F', personalTokenHash }).returning())[0]!;
    const foreign = await seed('iny', 'foreign-not-real');
    const deleted = await seed(tid, DELETED_TOKEN_HASH);
    const own = await seed(tid, 'own-not-real');
    for (const id of [randomUUID(), foreign.id, deleted.id]) {
      const res = await renew(id);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ code: 'NOT_FOUND' });
    }
    expect((await renew('nie-je-id')).status).toBe(400);
    const noId = await app.request(`/api/admin/t/${tid}/players/${own.id}/personal-link`, { method: 'POST', headers: { Cookie: cookie } });
    expect(noId.status).toBe(400);
    expect(((await noId.json()) as { code: string }).code).toBe('VALIDATION_ERROR');
    expect((await stored(foreign.id)).personalTokenHash).toBe('foreign-not-real');
    expect((await stored(deleted.id)).personalTokenHash).toBe(DELETED_TOKEN_HASH);
    expect((await stored(own.id)).personalTokenHash).toBe('own-not-real');
    expect(await audits()).toHaveLength(0);
  });

  it('REG-007 AC10: 401 without a console session, 403 for an organiser of another tournament', async () => {
    const { player, personalToken } = await addPlayerByHand(t.db, { name: NAME, age: 28, sex: 'F' });
    const organiser = await signIn('iny@example.test', 'organiser');
    expect((await renew(player.id, { Cookie: '' })).status).toBe(401);
    expect((await renew(player.id, { Cookie: organiser })).status).toBe(403);
    expect(await open(personalToken)).toBe(200);
  });

  it('REG-007 AC10: deleted at the same moment, the player never keeps a working link', async () => {
    for (let round = 0; round < 6; round += 1) {
      const { player } = await addPlayerByHand(t.db, { name: `Hráč ${round}`, age: 28, sex: 'F' });
      // A final placing keeps the record as an anonymous row, the case where the hash marks it as deleted.
      const [row] = await t.db.update(players).set({ finalPlacing: 1 }).where(eq(players.id, player.id)).returning();
      const [link] = await Promise.all([
        renewPersonalLink(t.db, player.id, 'admin@example.test', tid),
        deletePlayerData(t.db, player.id, playerVersion(row!.updatedAt), 'admin@example.test', { tournamentId: tid }),
      ]);
      expect((await stored(player.id)).personalTokenHash).toBe(DELETED_TOKEN_HASH);
      if (link?.personalToken) expect(await open(link.personalToken)).toBe(404);
    }
  });

  it('REG-007 AC10, PRV-004 AC1: a "Nový odkaz" that waits for a deletion finds the player deleted and leaves the mark alone', async () => {
    const { player } = await addPlayerByHand(t.db, { name: NAME, age: 28, sex: 'F' });
    let renewing: ReturnType<typeof renewPersonalLink> | undefined;
    let settled = false;
    // The order that would hurt: the deletion has written its mark but not committed when the renewal starts.
    await t.db.transaction(async (tx) => {
      await tx.update(players).set({ personalTokenHash: DELETED_TOKEN_HASH }).where(eq(players.id, player.id));
      renewing = renewPersonalLink(t.db, player.id, 'admin@example.test', tid).finally(() => { settled = true; });
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(settled).toBe(false);
    });
    expect(await renewing).toBeNull();
    expect((await stored(player.id)).personalTokenHash).toBe(DELETED_TOKEN_HASH);
    expect(await audits()).toHaveLength(0);
  });

  it('REG-007 AC10: of two made at the same moment, exactly one link works', async () => {
    const { player } = await addPlayerByHand(t.db, { name: NAME, age: 28, sex: 'F' });
    const answers = await Promise.all((await Promise.all([renew(player.id), renew(player.id)])).map((r) => r.json() as Promise<Answer>));
    const opened = await Promise.all(answers.map((a) => open(a.personalToken!)));
    expect(opened.sort()).toEqual([200, 404]);
  });

  it('REG-007 AC11, PLT-001 AC2: a repeated request id changes nothing and answers success without the link', async () => {
    const add = { 'x-request-id': randomUUID() };
    const body = { name: NAME, age: 28, sex: 'F' };
    const first = (await (await post('', body, add)).json()) as Answer;
    const again = await post('', body, add);
    expect(again.status).toBe(201);
    expect(again.headers.get('x-idempotent-replay')).toBe('true');
    const repeated = (await again.json()) as Answer;
    expect(repeated).toEqual({ ...first, personalToken: null });
    expect(await t.db.select().from(players)).toHaveLength(1);

    const id = first.player!.id;
    const key = { 'x-request-id': randomUUID() };
    // Sent twice at the same moment, then once more: one link is made, and only one of the answers holds it.
    const both = await Promise.all((await Promise.all([renew(id, key), renew(id, key)])).map((r) => r.json() as Promise<Answer>));
    const third = await renew(id, key);
    expect(third.status).toBe(200);
    expect(await third.json()).toEqual({ personalToken: null, tournamentId: tid });
    const tokens = both.map((a) => a.personalToken).filter((x) => x !== null);
    expect(tokens).toHaveLength(1);
    expect(await open(tokens[0]!)).toBe(200);
    expect(await audits()).toHaveLength(1);
  });

  it('PRV-005 AC10, ADM-005 AC3: the token is in no stored reply, audit entry or log line, and the audit names the player by id only', async () => {
    const added = (await (await post('', { name: NAME, age: 28, sex: 'F' })).json()) as Answer;
    const renewed = (await (await renew(added.player!.id)).json()) as Answer;
    const secrets = [added.personalToken!, renewed.personalToken!];
    const holds = (text: string) => secrets.some((s) => text.includes(s));

    const rows = await t.db.select().from(idempotencyRequests);
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      const opened = await openStoredReply(t.db, row, row.route);
      if (opened.kind !== 'reply') throw new Error('the stored reply must open');
      // The control: this is the real answer, opened, with the token taken out.
      expect(opened.body).toMatchObject({ personalToken: null, tournamentId: tid });
      expect(holds(JSON.stringify(opened.body))).toBe(false);
    }

    expect(holds(JSON.stringify(await t.db.select().from(auditEntries)))).toBe(false);
    const [entry] = await audits();
    expect(entry).toMatchObject({ who: 'admin@example.test', playerId: added.player!.id, tournamentId: tid, before: null, after: null });
    expect(JSON.stringify(entry)).not.toContain('Bieliková');

    expect(lines.some((line) => line.includes('/personal-link'))).toBe(true);
    expect(holds(lines.join('\n'))).toBe(false);
  });
});
