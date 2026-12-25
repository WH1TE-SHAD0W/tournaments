import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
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
import { decryptSecretCopy } from '../../../lib/secret-copy.js';
import { addPlayerByHand, editPlayer, executeBulkImport, hashPersonalToken, registerPlayer, renewPersonalLink, setArrived, setClubPlayer, showPersonalLink, withdrawPlayer } from '../service.js';

/** REG-007 items 8 to 15, PRV-005 items 1 and 10 (#1632, #1643), against a real Postgres. Synthetic Slovak names (docs/05-slovak.md). */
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
  const show = (id: string, headers: Record<string, string> = {}) => app.request(`/api/admin/t/${tid}/players/${id}/personal-link`, { headers: { Cookie: cookie, ...headers } });
  const shows = () => t.db.select().from(auditEntries).where(eq(auditEntries.what, 'player.personal_link_show'));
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
    const other = { personalTokenHash: '', personalTokenEncrypted: '' };
    expect({ ...after, ...other }).toEqual({ ...before, ...other });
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

  it('REG-003 AC2, PRV-005 AC1: every way a link is made stores its hash and a copy that opens only beside that hash, never the token', async () => {
    const added = await addPlayerByHand(t.db, { name: NAME, age: 28, sex: 'F' });
    const registered = await registerPlayer(t.db, { name: 'Ján Mrkvička', age: 30, sex: 'M' }, tid);
    await executeBulkImport(t.db, 'Peter Novák, 31, M\nEva Kráľová, 29, F', 'admin@example.test', { tournamentId: tid });
    const renewed = await renewPersonalLink(t.db, added.player.id, 'admin@example.test', tid);
    const known = new Map([[added.player.id, renewed!.personalToken!], [registered.player.id, registered.personalToken]]);
    const rows = await t.db.select().from(players);
    expect(rows).toHaveLength(4);
    for (const row of rows) {
      const token = decryptSecretCopy('personal-link', row.personalTokenHash, row.personalTokenEncrypted);
      expect(token !== null && hashPersonalToken(token) === row.personalTokenHash, row.name).toBe(true);
      if (known.has(row.id)) expect(token === known.get(row.id)).toBe(true);
      expect(row.personalTokenEncrypted!.includes(token!)).toBe(false);
      for (const other of rows) if (other.id !== row.id) expect(decryptSecretCopy('personal-link', other.personalTokenHash, row.personalTokenEncrypted)).toBeNull();
      // Another purpose's key does not open it (PLT-013).
      expect(decryptSecretCopy('referee-pin', row.personalTokenHash, row.personalTokenEncrypted)).toBeNull();
    }
  });

  it('REG-007 AC13: "Odkaz a QR" answers with the current link, twice the same, and the link keeps working', async () => {
    const { player, personalToken } = await addPlayerByHand(t.db, { name: NAME, age: 28, sex: 'F' });
    const before = await stored(player.id);
    for (let time = 0; time < 2; time += 1) {
      const res = await show(player.id);
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(await res.json()).toEqual({ personalToken, tournamentId: tid });
    }
    expect(await open(personalToken)).toBe(200);
    expect(await stored(player.id)).toEqual(before);
    const renewed = (await (await renew(player.id)).json()) as Answer;
    expect(await (await show(player.id)).json()).toEqual(renewed);
    await withdrawPlayer(t.db, player.id);
    expect((await show(player.id)).status).toBe(200);
  });

  it('REG-007 AC13: 401 without a session, 403 for another organiser, 404 for an unknown, foreign or deleted player, 400 for a bad id; none is audited (AC15)', async () => {
    await t.db.insert(tournaments).values({ id: 'iny', name: 'Iný pohár', date: '2026-12-30', venue: 'Nitra', status: 'Draft', settings: '{}', refereePinHash: 'x' });
    const own = await addPlayerByHand(t.db, { name: NAME, age: 28, sex: 'F' });
    const foreign = await addPlayerByHand(t.db, { name: 'Lucia Sokolová', age: 31, sex: 'F' }, 'admin@example.test', false, 'iny');
    const [deleted] = await t.db.insert(players).values({ tournamentId: tid, name: 'Anonymný hráč', personalTokenHash: DELETED_TOKEN_HASH }).returning();
    const answers: Array<[Response, number]> = [
      [await show(own.player.id, { Cookie: '' }), 401],
      [await show(own.player.id, { Cookie: await signIn('iny@example.test', 'organiser') }), 403],
      [await show(randomUUID()), 404],
      [await show(foreign.player.id), 404],
      [await show(deleted!.id), 404],
      [await show('nie-je-id'), 400],
    ];
    for (const [res, status] of answers) {
      expect(res.status).toBe(status);
      const text = await res.text();
      expect(text.includes(own.personalToken) || text.includes(foreign.personalToken)).toBe(false);
    }
    expect(await shows()).toHaveLength(0);
  });

  it('REG-007 AC14, PLT-013 AC3: with no copy, another key, damaged data or a copy left beside a newer hash the answer is 409, never an older link', async () => {
    const { player, personalToken } = await addPlayerByHand(t.db, { name: NAME, age: 28, sex: 'F' });
    const { personalTokenHash, personalTokenEncrypted } = await stored(player.id);
    const put = (values: Partial<typeof players.$inferInsert>) => t.db.update(players).set({ personalTokenHash, personalTokenEncrypted, ...values }).where(eq(players.id, player.id));
    const refused = async (label: string) => {
      const res = await show(player.id);
      expect(res.status, label).toBe(409);
      expect(await res.json(), label).toEqual({ code: 'LINK_COPY_UNAVAILABLE' });
    };
    await put({ personalTokenEncrypted: null }); // a player from before the column
    await refused('no copy');
    expect(await open(personalToken)).toBe(200);
    await put({ personalTokenEncrypted: `${personalTokenEncrypted!.slice(0, -4)}AAAA` });
    await refused('damaged');
    await put({ personalTokenHash: hashPersonalToken('newer-not-real') }); // "Nový odkaz" made by an older version of the app
    await refused('left beside a newer hash');
    await put({});
    const oldKey = process.env.PIN_ENCRYPTION_KEY;
    try {
      process.env.PIN_ENCRYPTION_KEY = 'ab'.repeat(32);
      await refused('another key');
    } finally {
      if (oldKey === undefined) delete process.env.PIN_ENCRYPTION_KEY;
      else process.env.PIN_ENCRYPTION_KEY = oldKey;
    }
    expect(await shows()).toHaveLength(0);
    // "Nový odkaz" repairs it.
    await put({ personalTokenEncrypted: null });
    const renewed = (await (await renew(player.id)).json()) as Answer;
    expect(await (await show(player.id)).json()).toEqual(renewed);
  });

  it('REG-007 AC15, PRV-005 AC10: a shown link is audited by the player\'s id only; its token is in no audit entry, log line or stored reply', async () => {
    const { player, personalToken } = await addPlayerByHand(t.db, { name: NAME, age: 28, sex: 'F' });
    expect((await show(player.id, { 'x-request-id': randomUUID() })).status).toBe(200);
    const entries = await shows();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ who: 'admin@example.test', playerId: player.id, tournamentId: tid, before: null, after: null });
    expect(JSON.stringify(await t.db.select().from(auditEntries)).includes(personalToken)).toBe(false);
    // A read that succeeds writes no log line; the same request refused (no copy) does.
    await t.db.update(players).set({ personalTokenEncrypted: null }).where(eq(players.id, player.id));
    expect((await show(player.id)).status).toBe(409);
    expect(lines.some((line) => line.includes('/personal-link'))).toBe(true);
    expect(lines.join('\n').includes(personalToken)).toBe(false);
    expect(await t.db.select().from(idempotencyRequests)).toHaveLength(0);
  });

  it('REG-007 AC15: when the audit entry cannot be saved, no link is shown', async () => {
    const { player, personalToken } = await addPlayerByHand(t.db, { name: NAME, age: 28, sex: 'F' });
    await t.db.execute(sql`ALTER TABLE audit_entries ADD CONSTRAINT refuse_shows CHECK (what <> 'player.personal_link_show')`);
    const res = await show(player.id);
    expect(res.status).toBe(500);
    expect((await res.text()).includes(personalToken)).toBe(false);
  });

  it('REG-007 AC15: pressed while the player is being deleted, it answers 404 and writes nothing', async () => {
    const { player } = await addPlayerByHand(t.db, { name: NAME, age: 28, sex: 'F' });
    let showing: ReturnType<typeof showPersonalLink> | undefined;
    let settled = false;
    await t.db.transaction(async (tx) => {
      await tx.update(players).set({ personalTokenHash: DELETED_TOKEN_HASH, personalTokenEncrypted: null }).where(eq(players.id, player.id));
      showing = showPersonalLink(t.db, player.id, 'admin@example.test', tid).finally(() => { settled = true; });
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(settled).toBe(false);
    });
    expect(await showing).toBeNull();
    expect(await shows()).toHaveLength(0);
  });

  it('PRV-004 AC1: deleting a player with results removes the copy with the hash', async () => {
    const { player } = await addPlayerByHand(t.db, { name: NAME, age: 28, sex: 'F' });
    const [row] = await t.db.update(players).set({ finalPlacing: 1 }).where(eq(players.id, player.id)).returning();
    await deletePlayerData(t.db, player.id, playerVersion(row!.updatedAt), 'admin@example.test', { tournamentId: tid });
    expect(await stored(player.id)).toMatchObject({ personalTokenHash: DELETED_TOKEN_HASH, personalTokenEncrypted: null });
  });

  it('PRV-005 AC1: the encrypted copy itself is in no answer about players and in no audit entry', async () => {
    const { player } = await addPlayerByHand(t.db, { name: NAME, age: 28, sex: 'F' });
    const answers = [
      await post('', { name: 'Eva Kráľová', age: 29, sex: 'F' }),
      await renew(player.id),
      await show(player.id),
      await app.request(`/api/admin/t/${tid}/players`, { headers: { Cookie: cookie } }),
      await app.request(`/api/admin/t/${tid}/audit`, { headers: { Cookie: cookie } }),
    ];
    await editPlayer(t.db, player.id, { age: 29 }, 'admin@example.test', tid);
    await setClubPlayer(t.db, player.id, true, 'admin@example.test', tid);
    await setArrived(t.db, player.id, false, 'admin@example.test', tid);
    await withdrawPlayer(t.db, player.id, 'admin@example.test', tid);
    const copies = (await t.db.select({ copy: players.personalTokenEncrypted }).from(players)).map((p) => p.copy!);
    expect(copies).toHaveLength(2);
    const texts = [...(await Promise.all(answers.map((res) => res.text()))), JSON.stringify(await t.db.select().from(auditEntries))];
    // `pc1.` begins every copy, so an older copy (before the renewal) is found too.
    for (const text of texts) expect(copies.some((copy) => text.includes(copy)) || text.includes('pc1.') || /personal_?token_?encrypted/i.test(text)).toBe(false);
  });
});
