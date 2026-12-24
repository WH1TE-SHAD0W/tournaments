import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../../app.js';
import { createTestDatabase, type TestDatabase } from '../../../lib/test-db.js';
import { auditEntries } from '../../audit/schema.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { getOrCreateTournament } from '../../tournament/service.js';
import { tournaments } from '../../tournament/schema.js';
import { deletePlayerData, playerVersion } from '../delete.js';
import { mergePlayers } from '../merge.js';
import { players } from '../schema.js';
import { acceptPlayer, addPlayerByHand, executeBulkImport, registerPlayer, setArrived, withdrawPlayer } from '../service.js';
import { groups, groupMemberships } from '../../divisions/group-schema.js';
import { divisions } from '../../divisions/schema.js';

/** ADM-021 (#1477): who has arrived, against a real Postgres. Synthetic Slovak names only (docs/05-slovak.md). */
type Status = 'active' | 'withdrawn' | 'waitlist' | 'pending';

describe('ADM-021: the organiser marks who has arrived', () => {
  let t: TestDatabase;
  let app: ReturnType<typeof createApp>;
  let tid: string;
  let cookie: string;

  beforeEach(async () => {
    t = await createTestDatabase();
    tid = (await getOrCreateTournament(t.db)).id;
    app = createApp({ db: t.db });
    const auth = createAuth(t.db);
    const body = { email: 'admin@example.test', password: `pw-${randomUUID()}` };
    await auth.api.signUpEmail({ body: { ...body, name: 'Test User' }, asResponse: false });
    await t.db.update(user).set({ role: 'platform_admin', emailVerified: true }).where(eq(user.email, body.email));
    cookie = (await auth.api.signInEmail({ body, asResponse: true })).headers.get('set-cookie') || '';
  });
  afterEach(async () => {
    await t.cleanup();
  });

  const seedPlayer = async (name: string, status: Status = 'active', arrivedAt: Date | null = null, tournamentId = tid) =>
    (await t.db.insert(players).values({ tournamentId, name, age: 31, sex: 'M', status, arrivedAt, personalTokenHash: `test-token-not-real-${randomUUID()}` }).returning())[0]!;
  const stored = async (id: string) => (await t.db.select().from(players).where(eq(players.id, id)))[0]!;
  const put = (id: string, body: unknown, headers: Record<string, string> = { Cookie: cookie }) =>
    app.request(`/api/admin/t/${tid}/players/${id}/arrived`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', 'x-request-id': randomUUID(), ...headers }, body: JSON.stringify(body),
    });
  const list = async (query = '') => {
    const res = await app.request(`/api/admin/t/${tid}/players${query}`, { headers: { Cookie: cookie } });
    return { status: res.status, rows: res.status === 200 ? ((await res.json()) as { players: Array<{ id: string; name: string; arrivedAt: string | null }> }).players : [] };
  };
  const marks = () => t.db.select().from(auditEntries).where(eq(auditEntries.what, 'player.arrived'));

  it('ADM-021 AC1, AC2, AC7: one request marks the player with the arrival time, another takes it back, each audited with the id and no name', async () => {
    const p = await seedPlayer('Jozef Hruška');
    expect(p.arrivedAt).toBeNull();
    const before = Date.now();
    const on = await put(p.id, { arrived: true });
    expect(on.status).toBe(200);
    const { player } = (await on.json()) as { player: { arrivedAt: string } };
    expect(new Date(player.arrivedAt).getTime()).toBeGreaterThanOrEqual(before);
    expect((await stored(p.id)).arrivedAt!.toISOString()).toBe(player.arrivedAt);
    expect((await list()).rows[0]!.arrivedAt).toBe(player.arrivedAt);

    expect((await put(p.id, { arrived: false })).status).toBe(200);
    expect((await stored(p.id)).arrivedAt).toBeNull();

    const entries = await marks();
    expect(entries.map((e) => [e.playerId, e.before, e.after])).toEqual(expect.arrayContaining([
      [p.id, { arrived: false }, { arrived: true }],
      [p.id, { arrived: true }, { arrived: false }],
    ]));
    expect(entries).toHaveLength(2);
    expect(entries.every((e) => e.who === 'admin@example.test')).toBe(true);
    expect(JSON.stringify(entries)).not.toContain('Hruška');
  });

  it('ADM-021 Default: ticking twice, also at the same moment, keeps the first time and writes one audit entry', async () => {
    const p = await seedPlayer('Mária Kováčová');
    expect((await Promise.all([put(p.id, { arrived: true }), put(p.id, { arrived: true })])).map((r) => r.status)).toEqual([200, 200]);
    const first = (await stored(p.id)).arrivedAt;
    expect(first).not.toBeNull();
    expect((await put(p.id, { arrived: true })).status).toBe(200);
    expect((await stored(p.id)).arrivedAt).toEqual(first);
    expect(await marks()).toHaveLength(1);
  });

  it('ADM-021 AC3: a pending, waitlisted or withdrawn player is refused (409 INVALID_STATE, field arrived) and nothing changes', async () => {
    const time = new Date('2026-12-29T07:30:00Z');
    for (const [status, arrivedAt] of [['pending', null], ['waitlist', null], ['withdrawn', time]] as const) {
      const p = await seedPlayer('Peter Novák', status, arrivedAt);
      for (const arrived of [true, false]) {
        const res = await put(p.id, { arrived });
        expect(res.status, status).toBe(409);
        expect(await res.json()).toEqual({ code: 'INVALID_STATE', field: 'arrived' });
      }
      expect((await stored(p.id)).arrivedAt).toEqual(arrivedAt);
    }
    expect(await marks()).toHaveLength(0);
  });

  it('ADM-021 AC1: an unknown player and another tournament\'s player are not found, a bad body is invalid, no session is refused', async () => {
    await t.db.insert(tournaments).values({ id: 'iny', name: 'Iný pohár', date: '2026-12-30', venue: 'Nitra', status: 'Draft', settings: '{}', refereePinHash: 'x' });
    const other = await seedPlayer('Lucia Sokolová', 'active', null, 'iny');
    const p = await seedPlayer('Martin Tomčík');
    expect((await put(other.id, { arrived: true })).status).toBe(404);
    expect((await stored(other.id)).arrivedAt).toBeNull();
    expect((await put(randomUUID(), { arrived: true })).status).toBe(404);
    expect((await put('nie-je-id', { arrived: true })).status).toBe(400);
    for (const bad of [{}, { arrived: 'true' }, { arrived: true, arrivedAt: '2026-12-29T00:00:00Z' }]) expect((await put(p.id, bad)).status).toBe(400);
    expect((await put(p.id, { arrived: true }, {})).status).toBe(401);
    expect((await stored(p.id)).arrivedAt).toBeNull();
  });

  it('ADM-021 AC4, REG-007 AC7: a player added by hand is present at once, except on the waitlist; the mark can be taken back', async () => {
    const added = await addPlayerByHand(t.db, { name: 'Zuzana Bieliková', age: 28, sex: 'F' });
    expect((await stored(added.player.id)).arrivedAt).not.toBeNull();
    await setArrived(t.db, added.player.id, false);
    expect((await stored(added.player.id)).arrivedAt).toBeNull();

    await t.db.update(tournaments).set({ settings: JSON.stringify({ playerCap: 1, waitlistEnabled: true }) }).where(eq(tournaments.id, tid));
    const waiting = await addPlayerByHand(t.db, { name: 'Ján Vlček', age: 40, sex: 'M' });
    expect(await stored(waiting.player.id)).toMatchObject({ status: 'waitlist', arrivedAt: null });
    // Default of item 4: accepting the player does not mark them.
    await t.db.update(tournaments).set({ settings: '{}' }).where(eq(tournaments.id, tid));
    await acceptPlayer(t.db, waiting.player.id);
    expect(await stored(waiting.player.id)).toMatchObject({ status: 'active', arrivedAt: null });
  });

  it('ADM-021 AC4, REG-007 AC7: a QR registration and an import are not present until ticked', async () => {
    const qr = await registerPlayer(t.db, { name: 'Katarína Mlynárová', age: 22, sex: 'F' });
    expect(JSON.stringify(qr)).not.toMatch(/arriv/i); // the public answer is built from this (PRV-001 item 7)
    await executeBulkImport(t.db, 'Jozef Hruška;31;M\nPeter Novák;44;M', 'admin@example.test', { requestId: randomUUID() });
    const rows = await t.db.select().from(players);
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.arrivedAt === null)).toBe(true);
  });

  it('ADM-003 AC6: the attendance filter keeps present or missing active players and works with the search and the other filters', async () => {
    const time = new Date('2026-12-29T07:30:00Z');
    await seedPlayer('Jozef Hruška', 'active', time);
    await seedPlayer('Mária Kováčová', 'active', time);
    await seedPlayer('Peter Novák');
    await seedPlayer('Ján Vlček', 'pending');
    await seedPlayer('Lucia Sokolová', 'withdrawn', time);
    await seedPlayer('Martin Tomčík', 'withdrawn');
    const names = async (q: string) => (await list(q)).rows.map((r) => r.name);
    expect(await names('?arrived=true')).toEqual(['Jozef Hruška', 'Mária Kováčová']);
    expect(await names('?arrived=false')).toEqual(['Peter Novák']);
    expect(await names('?arrived=')).toHaveLength(6);
    expect(await names('?arrived=true&q=kovac')).toEqual(['Mária Kováčová']);
    expect(await names('?arrived=true&clubPlayer=true')).toEqual([]);
    expect((await list('?arrived=yes')).status).toBe(400);
  });

  it('ADM-003 AC6: the status filter keeps one of the four statuses and works with the search and the attendance filter', async () => {
    await seedPlayer('Mária Kováčová', 'active', new Date('2026-12-29T07:30:00Z'));
    await seedPlayer('Peter Novák');
    await seedPlayer('Ján Vlček', 'pending');
    await seedPlayer('Lucia Sokolová', 'withdrawn');
    await seedPlayer('Martin Tomčík', 'waitlist');
    const names = async (q: string) => (await list(q)).rows.map((r) => r.name);
    expect(await names('?status=active')).toEqual(['Mária Kováčová', 'Peter Novák']);
    expect(await names('?status=pending')).toEqual(['Ján Vlček']);
    expect(await names('?status=withdrawn')).toEqual(['Lucia Sokolová']);
    expect(await names('?status=waitlist')).toEqual(['Martin Tomčík']);
    expect(await names('?status=')).toHaveLength(5);
    expect(await names('?status=active&arrived=true&q=kovac')).toEqual(['Mária Kováčová']);
    expect(await names('?status=pending&arrived=false')).toEqual([]);
    expect((await list('?status=deleted')).status).toBe(400);
  });

  it('ADM-003 AC6: the search and the category, "Klub", attendance and status filters all apply at once', async () => {
    const [mine, other] = (await t.db.insert(divisions).values([
      { id: randomUUID(), tournamentId: tid, name: 'Muži 18–35' },
      { id: randomUUID(), tournamentId: tid, name: 'Ženy' },
    ]).returning())!;
    const time = new Date('2026-12-29T07:30:00Z');
    // Each near miss fails exactly one of the five conditions.
    const seed = async (name: string, over: Partial<typeof players.$inferInsert> = {}) => {
      const p = await seedPlayer(name, 'active', time);
      await t.db.update(players).set({ divisionId: mine!.id, clubPlayer: true, ...over }).where(eq(players.id, p.id));
    };
    await seed('Mária Kováčová');
    await seed('Peter Novák');
    await seed('Jana Kováčová', { divisionId: other!.id });
    await seed('Zuzana Kováčová', { clubPlayer: false });
    await seed('Lucia Kováčová', { arrivedAt: null });
    await seed('Eva Kováčová', { status: 'withdrawn' });
    const rows = (await list(`?q=kovac&divisionId=${mine!.id}&clubPlayer=true&arrived=true&status=active`)).rows;
    expect(rows.map((r) => r.name)).toEqual(['Mária Kováčová']);
  });

  it('ADM-021 Default: merging duplicates keeps the earlier arrival time of the two', async () => {
    const early = new Date('2026-12-29T07:10:00Z');
    const late = new Date('2026-12-29T08:20:00Z');
    for (const [kept, removed, expected] of [[late, early, early], [early, late, early], [null, late, late], [early, null, early], [null, null, null]] as const) {
      const keep = await seedPlayer('Ján Vlček', 'active', kept);
      const dup = await seedPlayer('jan vlcek', 'active', removed);
      await mergePlayers(t.db, keep.id, dup.id);
      expect((await stored(keep.id)).arrivedAt).toEqual(expected);
      const [entry] = (await t.db.select().from(auditEntries).where(eq(auditEntries.playerId, keep.id))).filter((e) => e.what === 'player.merge');
      // AC7: the merge entry says when it changed the mark.
      expect((entry!.after as { arrived?: boolean }).arrived).toBe(expected !== kept ? true : undefined);
      await t.db.delete(players).where(eq(players.id, keep.id));
    }
  });

  it('ADM-021 AC4: merging a ticked, withdrawn record into a waiting one does not make the player present once accepted', async () => {
    const waiting = await seedPlayer('Ján Vlček', 'pending');
    const old = await seedPlayer('Ján Vlček', 'withdrawn', new Date('2026-12-29T07:10:00Z'));
    await mergePlayers(t.db, waiting.id, old.id);
    await acceptPlayer(t.db, waiting.id);
    expect(await stored(waiting.id)).toMatchObject({ status: 'active', arrivedAt: null });
  });

  it('ADM-021 Default: a withdrawn player keeps the stored time and is in neither filter', async () => {
    const time = new Date('2026-12-29T07:30:00Z');
    const p = await seedPlayer('Zuzana Bieliková', 'active', time);
    await withdrawPlayer(t.db, p.id);
    expect(await stored(p.id)).toMatchObject({ status: 'withdrawn', arrivedAt: time });
    expect((await list('?arrived=true')).rows).toEqual([]);
    expect((await list('?arrived=false')).rows).toEqual([]);
  });

  it('PRV-004 AC1, ADM-021 AC2: deleting a player who keeps results clears the arrival time, and a tick from an older screen is not found', async () => {
    const p = await seedPlayer('Katarína Mlynárová', 'active', new Date('2026-12-29T07:30:00Z'));
    await t.db.insert(divisions).values({ id: 'd1', tournamentId: tid, name: 'Ženy' });
    await t.db.insert(groups).values({ id: 'g1', divisionId: 'd1', name: 'A', locked: true });
    await t.db.insert(groupMemberships).values({ id: 'g1-1', groupId: 'g1', playerId: p.id, position: 1 });
    const result = await deletePlayerData(t.db, p.id, playerVersion(p.updatedAt));
    expect(result.mode).toBe('anonymised');
    expect((await stored(p.id)).arrivedAt).toBeNull();
    expect((await put(p.id, { arrived: true })).status).toBe(404);
    expect((await stored(p.id)).arrivedAt).toBeNull();
    expect((await list('?arrived=false')).rows).toEqual([]);
  });
});
