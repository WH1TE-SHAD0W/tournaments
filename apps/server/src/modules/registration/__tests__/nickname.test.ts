import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { createTestDatabase } from '../../../lib/test-db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { auditEntries } from '../../audit/schema.js';
import { idempotencyRequests } from '../../idempotency/schema.js';
import { openStoredReply } from '../../idempotency/service.js';
import { getOrCreateTournament } from '../../tournament/service.js';
import { createTournamentRoutes } from '../../tournament/routes.js';
import { tournaments } from '../../tournament/schema.js';
import { players } from '../schema.js';
import { createPublicRegistrationRoutes, createRegistrationRoutes } from '../routes.js';
import { addPlayerByHand, editPlayer, executeBulkImport, listDuplicatePairs, previewBulkImport, registerPlayer, withdrawPlayer } from '../service.js';
import { deletePlayerData, playerVersion } from '../delete.js';
import { mergePlayers } from '../merge.js';
import type { Db } from '../../../lib/db.js';

/** REG-008 and REG-007 items 5 and 6 (#1410): the public-name choice on every way in. Synthetic names. */
let seq = 0;

async function withApp(run: (ctx: { db: Db; send: (method: string, path: string, body: unknown) => Promise<Response>; row: (id: string) => Promise<typeof players.$inferSelect> }) => Promise<void>) {
  const { db, cleanup } = await createTestDatabase();
  try {
    await getOrCreateTournament(db);
    const app = registerErrorHandlers(
      new Hono()
        .route('/api/tournament', createTournamentRoutes(db))
        .route('/api/register', createPublicRegistrationRoutes(db))
        .route('/api/admin/players', createRegistrationRoutes(db)),
    );
    const send = async (method: string, path: string, body: unknown) =>
      app.request(path, { method, headers: { 'Content-Type': 'application/json', 'x-request-id': `req-nick-${++seq}` }, body: JSON.stringify(body) });
    const row = async (id: string) => (await db.select().from(players).where(eq(players.id, id)))[0]!;
    await run({ db, send, row });
  } finally {
    await cleanup();
  }
}

const playerIn = async (res: Response) => ((await res.json()) as { player: Record<string, unknown> & { id: string } }).player;
const open = (send: (m: string, p: string, b: unknown) => Promise<Response>) => send('PATCH', '/api/tournament', { registrationAction: 'open' });
const form = (extra: Record<string, unknown> = {}) => ({ name: 'Jakub Kováč', age: 25, sex: 'M', cfTurnstileToken: 'test-valid-turnstile-token', ...extra });
const kubo = { name: 'Jakub Kováč', age: 25, sex: 'M' as const, showName: false, nickname: 'Kubo' };

async function refusal(res: Response) {
  return { status: res.status, body: await res.json() };
}
const refused = (work: Promise<unknown>) => work.then(() => null, (e: { status: number; code: string; field?: string }) => ({ status: e.status, code: e.code, field: e.field }));
const TAKEN = { status: 409, code: 'NICKNAME_TAKEN', field: 'nickname' };
const INVALID = { status: 400, code: 'VALIDATION_ERROR', field: 'nickname' };

describe('REG-008: the public registration form', () => {
  it('REG-008 AC1, AC10: an unticked box stores the hidden name and the nickname in its stored form', () =>
    withApp(async ({ db, send }) => {
      await open(send);
      const res = await send('POST', '/api/register', form({ showName: false, nickname: '  Rýchly   Kubo ' }));
      expect(res.status).toBe(201);
      expect(await db.select().from(players)).toMatchObject([{ name: 'Jakub Kováč', showName: false, nickname: 'Rýchly Kubo' }]);
    }));

  it('REG-008 AC5, AC11: the public answer names a nicknamed player by the nickname only, with no sign that it is one', () =>
    withApp(async ({ db, send }) => {
      await open(send);
      const hidden = (await (await send('POST', '/api/register', form({ showName: false, nickname: 'Kubo' }))).json()) as { player: Record<string, unknown> };
      expect(hidden.player.name).toBe('Kubo');
      expect(JSON.stringify(hidden)).not.toMatch(/Jakub|Kováč|nickname|showName/);
      const [stored] = await db.select().from(idempotencyRequests).where(eq(idempotencyRequests.route, 'POST /api/register'));
      expect(await openStoredReply(db, stored!, 'POST /api/register')).toMatchObject({ kind: 'reply', body: hidden });
      const shown = await playerIn(await send('POST', '/api/register', form({ name: 'Peter Novák' })));
      expect(shown.name).toBe('Peter Novák');
      expect(Object.keys(shown)).toEqual(Object.keys(hidden.player));
    }));

  it('REG-008 AC1, AC14: a ticked or absent box shows the real name and ignores any nickname sent with it', () =>
    withApp(async ({ db, send }) => {
      await open(send);
      expect((await send('POST', '/api/register', form({ showName: true, nickname: 'debil' }))).status).toBe(201);
      expect((await send('POST', '/api/register', form({ name: 'Peter Novák', nickname: 'Kubo' }))).status).toBe(201);
      for (const p of await db.select().from(players)) expect(p).toMatchObject({ showName: true, nickname: null });
    }));

  it.each([
    ['missing', undefined],
    ['null', null],
    ['blank', '   '],
    ['one character', 'K'],
    ['31 characters', 'Ku'.repeat(15) + 'b'],
    ['offensive', 'Veľký debil'],
  ])('REG-008 AC1, AC2: an unticked box with a nickname that is %s is refused and stores nothing', (_what, nickname) =>
    withApp(async ({ db, send }) => {
      await open(send);
      expect(await refusal(await send('POST', '/api/register', form({ showName: false, nickname })))).toEqual({
        status: 400,
        body: { code: 'VALIDATION_ERROR', field: 'nickname' },
      });
      expect(await db.select().from(players)).toEqual([]);
    }));

  it('REG-008 AC2: a taken nickname is refused without saying whose it is', () =>
    withApp(async ({ db, send }) => {
      await open(send);
      await registerPlayer(db, kubo);
      await registerPlayer(db, { name: 'Peter Novák', age: 30, sex: 'M' });
      for (const nickname of ['kubo', 'KÚBO', ' Kubo ', 'jakub  kovac', 'peter novak']) {
        expect(await refusal(await send('POST', '/api/register', form({ name: 'Ján Varga', showName: false, nickname }))), nickname).toEqual({
          status: 409,
          body: { code: 'NICKNAME_TAKEN', field: 'nickname' },
        });
      }
      expect(await db.select().from(players)).toHaveLength(2);
    }));
});

describe('REG-008: which names are taken', () => {
  it('REG-008 AC10: a withdrawn player counts; the own real name does not; a real name is never refused', () =>
    withApp(async ({ db }) => {
      const first = await registerPlayer(db, kubo);
      await withdrawPlayer(db, first.player.id);
      expect(await refused(registerPlayer(db, { ...kubo, name: 'Ján Varga' }))).toEqual(TAKEN);
      expect(await refused(registerPlayer(db, { name: 'Ján Varga', age: 30, sex: 'M', showName: false, nickname: 'Jan Varga' }))).toBeNull();
      expect(await refused(registerPlayer(db, { name: 'Kubo', age: 40, sex: 'M' }))).toBeNull();
    }));

  it('REG-008 AC2: another tournament and a deleted player do not count', () =>
    withApp(async ({ db }) => {
      const current = await getOrCreateTournament(db);
      await db.insert(tournaments).values({ ...current, id: 'zz-other-cup' });
      await db.insert(players).values({ tournamentId: 'zz-other-cup', name: 'Peter Novák', age: 30, sex: 'M', personalTokenHash: 'example-not-a-secret', showName: false, nickname: 'Kubo' });
      await db.insert(players).values({ tournamentId: current.id, name: 'Anonymný hráč', personalTokenHash: 'deleted' });
      expect(await refused(registerPlayer(db, kubo, current.id))).toBeNull();
      expect(await refused(registerPlayer(db, { name: 'Ján Varga', age: 30, sex: 'M', showName: false, nickname: 'Anonymný hráč' }, current.id))).toBeNull();
    }));

  it('REG-008 AC2: of two registrations with one nickname at the same moment only one is stored', () =>
    withApp(async ({ db }) => {
      const results = await Promise.all([refused(registerPlayer(db, kubo)), refused(registerPlayer(db, { ...kubo, name: 'Ján Varga' }))]);
      expect(results.filter((r) => r === null)).toHaveLength(1);
      expect(results).toContainEqual(TAKEN);
    }));

  it('REG-008 AC2: an edit and a registration taking one nickname at the same moment: only one is stored', () =>
    withApp(async ({ db }) => {
      const peter = await registerPlayer(db, { name: 'Peter Novák', age: 30, sex: 'M' });
      const results = await Promise.all([
        refused(editPlayer(db, peter.player.id, { showName: false, nickname: 'Kubo' })),
        refused(registerPlayer(db, kubo)),
      ]);
      expect(results.filter((r) => r === null)).toHaveLength(1);
      expect((await db.select().from(players)).filter((p) => p.nickname === 'Kubo')).toHaveLength(1);
    }));
});

describe('REG-007 item 5: the admin add and edit forms', () => {
  it('REG-007 AC5: an added player shows the real name by default, or takes a nickname under the same rules', () =>
    withApp(async ({ send, row }) => {
      const plain = await playerIn(await send('POST', '/api/admin/players', { name: 'Peter Novák', age: 30, sex: 'M' }));
      expect(await row(plain.id)).toMatchObject({ showName: true, nickname: null });
      const added = await playerIn(await send('POST', '/api/admin/players', kubo));
      expect(added).toMatchObject({ name: 'Jakub Kováč', showName: false, nickname: 'Kubo' });
      expect(await refusal(await send('POST', '/api/admin/players', { ...kubo, name: 'Ján Varga' }))).toEqual({ status: 409, body: { code: 'NICKNAME_TAKEN', field: 'nickname' } });
      expect(await refusal(await send('POST', '/api/admin/players', { ...kubo, nickname: 'K' }))).toEqual({ status: 400, body: { code: 'VALIDATION_ERROR', field: 'nickname' } });
    }));

  it('REG-007 AC5: an edit sets, changes and clears the nickname; each change is audited', () =>
    withApp(async ({ db, send, row }) => {
      const { player } = await addPlayerByHand(db, { name: 'Jakub Kováč', age: 25, sex: 'M' });
      const edit = async (body: unknown) => (await send('PATCH', `/api/admin/players/${player.id}`, body)).status;
      expect(await edit({ showName: false, nickname: ' Kubo ' })).toBe(200);
      expect(await row(player.id)).toMatchObject({ showName: false, nickname: 'Kubo' });
      expect(await edit({ nickname: 'Kubko' })).toBe(200);
      expect(await row(player.id)).toMatchObject({ showName: false, nickname: 'Kubko' });
      expect(await edit({ showName: true, nickname: 'Kubko' })).toBe(200); // REG-008 item 14
      expect(await row(player.id)).toMatchObject({ showName: true, nickname: null });
      const audits = (await db.select().from(auditEntries).where(eq(auditEntries.what, 'player.edit'))).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
      expect(audits.map((a) => [a.before, a.after].map((v) => (v as { nickname: string | null }).nickname))).toEqual([[null, 'Kubo'], ['Kubo', 'Kubko'], ['Kubko', null]]);
    }));

  it('REG-007 AC5: an edit that breaks the rules is refused and changes nothing; other fields keep the choice', () =>
    withApp(async ({ db, row }) => {
      await addPlayerByHand(db, { name: 'Peter Novák', age: 30, sex: 'M', showName: false, nickname: 'Peťo' });
      const { player } = await addPlayerByHand(db, { name: 'Jakub Kováč', age: 25, sex: 'M' });
      expect(await refused(editPlayer(db, player.id, { showName: false }))).toEqual(INVALID);
      expect(await refused(editPlayer(db, player.id, { showName: false, nickname: 'debil' }))).toEqual(INVALID);
      expect(await refused(editPlayer(db, player.id, { showName: false, nickname: 'peto' }))).toEqual(TAKEN);
      expect(await refused(editPlayer(db, player.id, { showName: false, nickname: 'Peter Novak' }))).toEqual(TAKEN);
      expect(await row(player.id)).toMatchObject({ showName: true, nickname: null });

      expect(await refused(editPlayer(db, player.id, { nickname: 'Kubo' }))).toBeNull(); // the box is still ticked
      expect(await row(player.id)).toMatchObject({ showName: true, nickname: null });
      await editPlayer(db, player.id, { showName: false, nickname: 'Kubo' });
      expect(await refused(editPlayer(db, player.id, { nickname: null }))).toEqual(INVALID);
      await editPlayer(db, player.id, { age: 26 });
      expect(await row(player.id)).toMatchObject({ age: 26, showName: false, nickname: 'Kubo' });
    }));

  it('REG-007 AC5, REG-008 AC10: a nickname sent back unchanged never blocks an edit, even when a later real name equals it', () =>
    withApp(async ({ db, row }) => {
      const { player } = await addPlayerByHand(db, kubo);
      await addPlayerByHand(db, { name: 'Kubo', age: 40, sex: 'M' });
      expect(await refused(editPlayer(db, player.id, { age: 26, showName: false, nickname: 'Kubo' }))).toBeNull();
      expect(await row(player.id)).toMatchObject({ age: 26, nickname: 'Kubo' });
    }));
});

describe('REG-007 item 6: the import\'s nickname cell', () => {
  it('REG-007 AC6: the preview reads the fifth cell and names the reason of a bad one; other rows are not affected', () =>
    withApp(async ({ db }) => {
      await addPlayerByHand(db, { name: 'Peter Novák', age: 30, sex: 'M', showName: false, nickname: 'Peťo' });
      const rows = await previewBulkImport(
        db,
        [
          'Meno;Vek;Pohlavie;Klub;Prezývka',
          'Jakub Kováč;25;M;;  Kubo ',
          'Ján Varga;30;M;áno;KUBO',
          'Martin Tóth;30;M;;peto',
          'Michal Baláž;30;M;;Peter Novak',
          'Tomáš Molnár;30;M;;K',
          'Marek Szabó;30;M;;debil',
          'Lukáš Horváth;30;M;;jakub kovac',
          'Adam Horváth;30;M;nie;',
          'Filip Horváth;30;M',
        ].join('\n'),
      );
      expect(rows.map((r) => [r.rowNumber, r.nickname, r.status, r.reason])).toEqual([
        [2, 'Kubo', 'valid', undefined],
        [3, 'KUBO', 'invalid', 'NICKNAME_TAKEN'],
        [4, 'peto', 'invalid', 'NICKNAME_TAKEN'],
        [5, 'Peter Novak', 'invalid', 'NICKNAME_TAKEN'],
        [6, 'K', 'invalid', 'NICKNAME_INVALID'],
        [7, 'debil', 'invalid', 'NICKNAME_INVALID'],
        [8, 'jakub kovac', 'invalid', 'NICKNAME_TAKEN'],
        [9, null, 'valid', undefined],
        [10, null, 'valid', undefined],
      ]);
    }));

  it('REG-007 AC6: an earlier row that is itself invalid takes no nickname', () =>
    withApp(async ({ db }) => {
      const rows = await previewBulkImport(db, 'Ján Varga;x;M;;Kubo\nJakub Kováč;25;M;;Kubo');
      expect(rows.map((r) => r.reason)).toEqual(['AGE_INVALID', undefined]);
    }));

  it('REG-007 AC6: saving stores the nickname with the real name hidden, skips a taken one and audits no name', () =>
    withApp(async ({ db }) => {
      const result = await executeBulkImport(db, 'Jakub Kováč;25;M;;Kubo\nJán Varga;30;M;;kubo\nPeter Novák;30;M');
      expect(result).toMatchObject({ importedCount: 2, errors: [{ rowNumber: 2, reason: 'NICKNAME_TAKEN' }] });
      const stored = await db.select({ name: players.name, showName: players.showName, nickname: players.nickname }).from(players);
      expect(stored).toHaveLength(2);
      expect(stored).toContainEqual({ name: 'Jakub Kováč', showName: false, nickname: 'Kubo' });
      expect(stored).toContainEqual({ name: 'Peter Novák', showName: true, nickname: null });
      expect(JSON.stringify(await db.select().from(auditEntries))).not.toContain('Kubo');
    }));
});

describe('REG-008 item 9: duplicates, merge and delete', () => {
  it('REG-008 AC9: duplicates compare real names only, and a merge keeps the kept record\'s choice', () =>
    withApp(async ({ db, row }) => {
      const keep = await addPlayerByHand(db, kubo);
      const dup = await addPlayerByHand(db, { ...kubo, nickname: 'Kubko' });
      const plain = await addPlayerByHand(db, { name: 'Kubo', age: 25, sex: 'M' });
      expect(dup.player.isDuplicate).toBe(true);
      expect(plain.player.isDuplicate).toBe(false);
      expect(await listDuplicatePairs(db)).toHaveLength(1);
      await mergePlayers(db, keep.player.id, dup.player.id);
      expect(await row(keep.player.id)).toMatchObject({ showName: false, nickname: 'Kubo' });
      expect(JSON.stringify([await db.select().from(players), await db.select().from(auditEntries)])).not.toContain('Kubko');
    }));

  it('PRV-004 AC1, REG-008 AC9: deleting a player with no result removes the nickname with the record and its audit copies', () =>
    withApp(async ({ db, row }) => {
      const { player } = await addPlayerByHand(db, kubo);
      const result = await deletePlayerData(db, player.id, playerVersion((await row(player.id)).updatedAt));
      expect(result.mode).toBe('removed');
      expect(JSON.stringify([await db.select().from(players), await db.select().from(auditEntries)])).not.toContain('Kubo');
    }));

  it('PRV-004 AC1, REG-008 AC9: other players\' data that equals the nickname is left alone', () =>
    withApp(async ({ db, row }) => {
      const namesake = await addPlayerByHand(db, { name: 'Kubo', age: 40, sex: 'M' });
      const before = await db.select().from(auditEntries).where(eq(auditEntries.playerId, namesake.player.id));
      for (const nickname of ['active', 'name']) {
        const { player } = await addPlayerByHand(db, { ...kubo, nickname });
        await db.update(players).set({ finalPlacing: 1 }).where(eq(players.id, player.id));
        await deletePlayerData(db, player.id, playerVersion((await row(player.id)).updatedAt));
      }
      expect(await db.select().from(auditEntries).where(eq(auditEntries.playerId, namesake.player.id))).toEqual(before);

      const vlk = await addPlayerByHand(db, { ...kubo, nickname: 'Vlk' });
      const later = await addPlayerByHand(db, { name: 'Vlk', age: 40, sex: 'M' }); // allowed (REG-008 item 10)
      const laterAudit = await db.select().from(auditEntries).where(eq(auditEntries.playerId, later.player.id));
      await deletePlayerData(db, vlk.player.id, playerVersion((await row(vlk.player.id)).updatedAt));
      expect(await db.select().from(auditEntries).where(eq(auditEntries.playerId, later.player.id))).toEqual(laterAudit);
    }));

  it('PRV-004 AC1: an edit of a deleted player is not found and stores nothing', () =>
    withApp(async ({ db, row }) => {
      const { player } = await addPlayerByHand(db, kubo);
      await db.update(players).set({ finalPlacing: 1 }).where(eq(players.id, player.id));
      await deletePlayerData(db, player.id, playerVersion((await row(player.id)).updatedAt));
      const deleted = await row(player.id);
      expect(await editPlayer(db, player.id, { name: 'Jakub Kováč', showName: false, nickname: 'Kubo' })).toBeNull();
      expect(await row(player.id)).toEqual(deleted);
    }));

  it('PRV-004 AC1, REG-008 AC9: deleting a player with a result clears the nickname from the record and every audit entry', () =>
    withApp(async ({ db, row }) => {
      const { player } = await addPlayerByHand(db, kubo);
      const other = await addPlayerByHand(db, { name: 'Peter Novák', age: 30, sex: 'M', showName: false, nickname: 'Kubova mama' });
      await db.update(players).set({ finalPlacing: 1 }).where(eq(players.id, player.id));
      await db.insert(auditEntries).values({ who: 'admin@example.test', what: 'division.move_players', after: { moved: [{ id: player.id, nickname: 'Kubo' }, { id: other.player.id, nickname: 'Kubova mama' }] } });
      const result = await deletePlayerData(db, player.id, playerVersion((await row(player.id)).updatedAt));
      expect(result.mode).toBe('anonymised');
      expect(await row(player.id)).toMatchObject({ showName: true, nickname: null });
      const audits = await db.select().from(auditEntries);
      expect(JSON.stringify(audits)).not.toContain('"Kubo"');
      expect(audits.find((a) => a.what === 'division.move_players')!.after).toEqual({
        moved: [{ id: player.id, nickname: null }, { id: other.player.id, nickname: 'Kubova mama' }],
      });
      expect(await refused(addPlayerByHand(db, { ...kubo, name: 'Ján Varga' }))).toBeNull(); // the nickname is free again
    }));
});
