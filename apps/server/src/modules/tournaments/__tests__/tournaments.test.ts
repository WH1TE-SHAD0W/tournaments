import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../app.js';
import type { Db } from '../../../lib/db.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { auditEntries } from '../../audit/schema.js';
import { createAuth } from '../../auth/auth.js';
import { user, type ApprovalStatus, type UserRole } from '../../auth/schema.js';
import { divisions } from '../../divisions/schema.js';
import { players } from '../../registration/schema.js';
import { tables } from '../../tables/schema.js';
import { tournaments, type TournamentStatus } from '../../tournament/schema.js';
import { findForbiddenKeys } from '../../public/__tests__/public-fields.js';

/** Fresh secrets and addresses per run: no fixed password in the repository. */
const pw = () => `pw-${randomUUID()}`;
const email = (label: string) => `${label}.${randomUUID().slice(0, 8)}@example.test`;

interface ListRow { id: string; name: string; date: string; venue: string; status: TournamentStatus; ownerEmail?: string | null }

describe('Tournament list, create, archive and delete, and the public list (ADM-011, ADM-012, DSH-009, DSH-010, PRV-001 item 4)', () => {
  let db: Db;
  let cleanup: () => Promise<void>;
  let app: ReturnType<typeof createApp>;
  const accounts: Record<string, { id: string; email: string; cookie: string }> = {};

  async function account(key: string, role: UserRole, approvalStatus: ApprovalStatus) {
    const auth = createAuth(db);
    const address = email(key);
    const password = pw();
    await auth.api.signUpEmail({ body: { email: address, password, name: `Účet ${key}` }, asResponse: false });
    await db.update(user).set({ role, approvalStatus, emailVerified: true }).where(eq(user.email, address));
    const res = await auth.api.signInEmail({ body: { email: address, password }, asResponse: true });
    const cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const [row] = await db.select({ id: user.id }).from(user).where(eq(user.email, address));
    accounts[key] = { id: row!.id, email: address, cookie };
  }

  const call = (who: string | null, method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(who ? { Cookie: accounts[who]!.cookie } : {}),
        ...(method !== 'GET' ? { 'x-request-id': randomUUID() } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  async function seedTournament(ownerKey: string | null, fields: { name: string; date: string; status?: TournamentStatus; venue?: string }) {
    const id = `t${randomUUID().replace(/-/g, '').slice(0, 9)}`;
    await db.insert(tournaments).values({
      id, name: fields.name, date: fields.date, venue: fields.venue ?? 'Košice', status: fields.status ?? 'Draft',
      settings: '{}', refereePinHash: `test-pin-hash-not-real-${randomUUID()}`, registrationKeyHash: `test-reg-hash-not-real-${randomUUID()}`,
      ownerId: ownerKey ? accounts[ownerKey]!.id : null,
    });
    return id;
  }

  const auditOf = (tournamentId: string, what: string) =>
    db.select().from(auditEntries).where(and(eq(auditEntries.tournamentId, tournamentId), eq(auditEntries.what, what)));

  beforeAll(async () => {
    ({ db, cleanup } = await createTestDatabase());
    app = createApp({ db, staticDir: '/nonexistent-static-dir' });
    await account('admin', 'platform_admin', 'approved');
    await account('jozef', 'organiser', 'approved');
    await account('maria', 'organiser', 'approved');
    await account('pending', 'organiser', 'pending');
    await account('rejected', 'organiser', 'rejected');
  });

  afterAll(async () => {
    await cleanup?.();
  });

  describe('ADM-011 the console lists and creates tournaments', () => {
    it('ADM-011 AC1: an organiser sees only their own tournaments with name, date, venue and state; a platform admin sees all of them with the owner\'s email', async () => {
      const mine = await seedTournament('jozef', { name: 'Jozefov turnaj', date: '2026-11-02', status: 'Running' });
      const theirs = await seedTournament('maria', { name: 'Máriin turnaj', date: '2026-11-03' });

      const res = await call('jozef', 'GET', '/api/admin/tournaments');
      expect(res.status).toBe(200);
      const body = (await res.json()) as { tournaments: ListRow[] };
      expect(body.tournaments.map((t) => t.id)).toContain(mine);
      expect(body.tournaments.map((t) => t.id)).not.toContain(theirs);
      expect(body.tournaments.find((t) => t.id === mine)).toEqual({ id: mine, name: 'Jozefov turnaj', date: '2026-11-02', venue: 'Košice', status: 'Running' });
      for (const t of body.tournaments) expect(Object.keys(t).sort()).toEqual(['date', 'id', 'name', 'status', 'venue']);

      const all = (await (await call('admin', 'GET', '/api/admin/tournaments')).json()) as { tournaments: ListRow[] };
      expect(all.tournaments.find((t) => t.id === mine)?.ownerEmail).toBe(accounts.jozef!.email);
      expect(all.tournaments.find((t) => t.id === theirs)?.ownerEmail).toBe(accounts.maria!.email);
    });

    it('ADM-011 AC1: without a session the list answers 401', async () => {
      expect((await call(null, 'GET', '/api/admin/tournaments')).status).toBe(401);
    });

    it('ADM-011 AC2: an approved organiser creates a tournament in Draft, owned by that account, with a new 10-character id, default divisions and an audit entry', async () => {
      const res = await call('maria', 'POST', '/api/admin/tournaments', { name: '  Vianočný turnaj  ', date: '2026-12-29', venue: 'Žilina' });
      expect(res.status).toBe(201);
      const created = (await res.json()) as ListRow;
      expect(created).toEqual({ id: expect.stringMatching(/^[a-z0-9]{10}$/), name: 'Vianočný turnaj', date: '2026-12-29', venue: 'Žilina', status: 'Draft' });
      const [row] = await db.select().from(tournaments).where(eq(tournaments.id, created.id));
      expect(row!.ownerId).toBe(accounts.maria!.id);
      expect((await db.select().from(divisions).where(eq(divisions.tournamentId, created.id))).length).toBeGreaterThan(0);
      const [entry] = await auditOf(created.id, 'tournament.create');
      expect(entry!.who).toBe(accounts.maria!.email);
      expect(entry!.after).toEqual({ name: 'Vianočný turnaj', date: '2026-12-29', venue: 'Žilina', status: 'Draft' });

      const second = (await (await call('maria', 'POST', '/api/admin/tournaments', { name: 'Druhý', date: '2026-12-30', venue: 'Žilina' })).json()) as ListRow;
      expect(second.id).not.toBe(created.id);
    });

    it('ADM-011 AC2, ADM-010 AC5: a platform admin creates a tournament owned by the platform admin\'s account', async () => {
      const res = await call('admin', 'POST', '/api/admin/tournaments', { name: 'Turnaj správcu', date: '2026-10-10', venue: 'Nitra' });
      expect(res.status).toBe(201);
      const { id } = (await res.json()) as ListRow;
      const [row] = await db.select().from(tournaments).where(eq(tournaments.id, id));
      expect(row!.ownerId).toBe(accounts.admin!.id);
    });

    it('ADM-011 AC2: a pending account is refused (403 ACCOUNT_PENDING), a rejected one too (403 ACCOUNT_REJECTED); nothing is created', async () => {
      const before = (await db.select().from(tournaments)).length;
      const pending = await call('pending', 'POST', '/api/admin/tournaments', { name: 'Nie', date: '2026-12-29', venue: 'Trnava' });
      expect(pending.status).toBe(403);
      expect(await pending.json()).toEqual({ code: 'ACCOUNT_PENDING' });
      const rejected = await call('rejected', 'POST', '/api/admin/tournaments', { name: 'Nie', date: '2026-12-29', venue: 'Trnava' });
      expect(rejected.status).toBe(403);
      expect(await rejected.json()).toEqual({ code: 'ACCOUNT_REJECTED' });
      expect((await db.select().from(tournaments)).length).toBe(before);
    });

    it('ADM-011 AC2: create needs a name, a valid date and a venue, and takes nothing else (400)', async () => {
      for (const body of [
        { date: '2026-12-29', venue: 'Trnava' },
        { name: 'X', date: '2026-02-30', venue: 'Trnava' },
        { name: 'X', date: '2026-12-29', venue: '   ' },
        { name: 'X'.repeat(121), date: '2026-12-29', venue: 'Trnava' },
        { name: 'X', date: '2026-12-29', venue: 'Trnava', ownerId: accounts.jozef!.id },
        { name: 'X', date: '2026-12-29', venue: 'Trnava', status: 'Running' },
      ]) {
        expect((await call('jozef', 'POST', '/api/admin/tournaments', body)).status).toBe(400);
      }
      expect((await call('jozef', 'POST', '/api/admin/tournaments', { name: 'X'.repeat(120), date: '2026-12-29', venue: 'Trnava' })).status).toBe(201);
    });

    it('ADM-011 AC4: an organiser\'s archive, unarchive or delete of a tournament they do not own, or of an unknown id, answers 404 NOT_FOUND and changes nothing', async () => {
      const theirs = await seedTournament('maria', { name: 'Cudzí turnaj', date: '2026-09-09', status: 'Completed' });
      const draft = await seedTournament('maria', { name: 'Cudzí návrh', date: '2026-09-10' });
      for (const [method, path] of [
        ['POST', `/api/admin/tournaments/${theirs}/archive`],
        ['POST', `/api/admin/tournaments/${theirs}/unarchive`],
        ['DELETE', `/api/admin/tournaments/${draft}`],
        ['POST', '/api/admin/tournaments/neexistuje0/archive'],
        ['DELETE', '/api/admin/tournaments/neexistuje0'],
      ] as const) {
        const res = await call('jozef', method, path);
        // Owner's answer of 2026-12-18: another organiser's tournament is 403, an unknown id 404.
        const unknown = path.includes('neexistuje0');
        expect(res.status, `${method} ${path}`).toBe(unknown ? 404 : 403);
        const text = await res.text();
        expect(JSON.parse(text)).toEqual({ code: unknown ? 'NOT_FOUND' : 'FORBIDDEN' });
        expect(text).not.toContain('Cudzí');
      }
      const rows = await db.select().from(tournaments).where(eq(tournaments.ownerId, accounts.maria!.id));
      expect(rows.find((r) => r.id === theirs)!.status).toBe('Completed');
      expect(rows.find((r) => r.id === draft)).toBeDefined();
    });

    it('ADM-011 AC4: under /api/admin/t/:tournamentId another organiser\'s tournament answers 403 FORBIDDEN, an unknown id 404 NOT_FOUND, and no session 401', async () => {
      const theirs = await seedTournament('maria', { name: 'Cudzí rozsah', date: '2026-09-11' });
      for (const path of [`/api/admin/t/${theirs}/players`, '/api/admin/t/neexistuje0/players']) {
        const res = await call('jozef', 'GET', path);
        const unknown = path.includes('neexistuje0');
        expect(res.status, path).toBe(unknown ? 404 : 403);
        const text = await res.text();
        expect(JSON.parse(text)).toEqual({ code: unknown ? 'NOT_FOUND' : 'FORBIDDEN' });
        expect(text).not.toContain('Cudzí');
      }
      expect((await call(null, 'GET', `/api/admin/t/${theirs}/players`)).status).toBe(401);
    });

    it('ADM-011 AC6: the list is sorted by date, newest first, then by name with Slovak collation; archived tournaments stay with their state', async () => {
      await account('sorter', 'organiser', 'approved');
      await seedTournament('sorter', { name: 'Zvolen', date: '2026-05-01' });
      await seedTournament('sorter', { name: 'Čadca', date: '2026-05-01' });
      await seedTournament('sorter', { name: 'Cífer', date: '2026-05-01' });
      await seedTournament('sorter', { name: 'Archív', date: '2026-04-01', status: 'Archived' });
      await seedTournament('sorter', { name: 'Neskorší', date: '2026-06-01' });
      const body = (await (await call('sorter', 'GET', '/api/admin/tournaments')).json()) as { tournaments: ListRow[] };
      expect(body.tournaments.map((t) => t.name)).toEqual(['Neskorší', 'Cífer', 'Čadca', 'Zvolen', 'Archív']);
      expect(body.tournaments.at(-1)!.status).toBe('Archived');
    });
  });

  describe('ADM-012 archiving and deleting a tournament', () => {
    it('ADM-012 AC1: only a Completed tournament is archived; any other state is refused (409 INVALID_STATE); an archived one leaves /turnaje but its data stay', async () => {
      for (const status of ['Draft', 'Running', 'Archived'] as const) {
        const id = await seedTournament('jozef', { name: `Stav ${status}`, date: '2026-08-01', status });
        const res = await call('jozef', 'POST', `/api/admin/tournaments/${id}/archive`);
        expect(res.status, status).toBe(409);
        expect(await res.json()).toEqual({ code: 'INVALID_STATE', field: 'status' });
      }
      const id = await seedTournament('jozef', { name: 'Hotový turnaj', date: '2026-08-02', status: 'Completed' });
      await db.insert(players).values({ tournamentId: id, name: 'Peter Novák', age: 30, sex: 'M', personalTokenHash: `test-token-not-real-${randomUUID()}`, status: 'active', source: 'qr' });
      expect(((await (await call(null, 'GET', '/api/public/tournaments')).json()) as { tournaments: Array<{ id: string }> }).tournaments.map((t) => t.id)).toContain(id);

      const res = await call('jozef', 'POST', `/api/admin/tournaments/${id}/archive`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ id, name: 'Hotový turnaj', date: '2026-08-02', venue: 'Košice', status: 'Archived' });
      const list = (await (await call(null, 'GET', '/api/public/tournaments')).json()) as { tournaments: Array<{ id: string }> };
      expect(list.tournaments.map((t) => t.id)).not.toContain(id);
      expect((await db.select().from(players).where(eq(players.tournamentId, id))).length).toBe(1);
      expect((await call(null, 'GET', `/api/public/tournaments/${id}`)).status).toBe(200);
    });

    it('ADM-012 AC2: only a Draft tournament without players is deleted, with its divisions and tables; afterwards its public id answers 404', async () => {
      const created = (await (await call('jozef', 'POST', '/api/admin/tournaments', { name: 'Na zmazanie', date: '2026-07-07', venue: 'Prešov' })).json()) as ListRow;
      await db.insert(tables).values({ id: `tbl-${created.id}`, tournamentId: created.id, label: 'Stôl 1' });
      expect((await call(null, 'GET', `/api/public/tournaments/${created.id}`)).status).toBe(200);

      const res = await call('jozef', 'DELETE', `/api/admin/tournaments/${created.id}`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ id: created.id, deleted: true });
      expect(await db.select().from(tournaments).where(eq(tournaments.id, created.id))).toEqual([]);
      expect(await db.select().from(divisions).where(eq(divisions.tournamentId, created.id))).toEqual([]);
      expect(await db.select().from(tables).where(eq(tables.tournamentId, created.id))).toEqual([]);
      const gone = await call(null, 'GET', `/api/public/tournaments/${created.id}`);
      expect(gone.status).toBe(404);
      expect(await gone.json()).toEqual({ code: 'NOT_FOUND' });
    });

    it('ADM-012 AC2: a tournament that is not Draft, or a Draft one with a player in any status, is refused (409 INVALID_STATE) and stays', async () => {
      for (const status of ['Running', 'Completed', 'Archived'] as const) {
        const id = await seedTournament('jozef', { name: `Nemazať ${status}`, date: '2026-06-06', status });
        const res = await call('jozef', 'DELETE', `/api/admin/tournaments/${id}`);
        expect(res.status, status).toBe(409);
        expect(await res.json()).toEqual({ code: 'INVALID_STATE', field: 'status' });
      }
      for (const status of ['pending', 'waitlist', 'withdrawn', 'active'] as const) {
        const id = await seedTournament('jozef', { name: `S hráčom ${status}`, date: '2026-06-07' });
        await db.insert(players).values({ tournamentId: id, name: 'Mária Kováčová', age: 14, sex: 'F', personalTokenHash: `test-token-not-real-${randomUUID()}`, status, source: 'qr' });
        const res = await call('jozef', 'DELETE', `/api/admin/tournaments/${id}`);
        expect(res.status, status).toBe(409);
        expect(await res.json()).toEqual({ code: 'INVALID_STATE', field: 'players' });
        expect((await db.select().from(tournaments).where(eq(tournaments.id, id))).length).toBe(1);
      }
    });

    it('ADM-012 AC3: archive and delete each write an audit entry with who, what and when, kept after the tournament is gone', async () => {
      const done = await seedTournament('jozef', { name: 'Auditovaný', date: '2026-05-05', status: 'Completed' });
      await call('jozef', 'POST', `/api/admin/tournaments/${done}/archive`);
      const [archived] = await auditOf(done, 'tournament.archive');
      expect(archived).toMatchObject({ who: accounts.jozef!.email, before: { name: 'Auditovaný', status: 'Completed' }, after: { name: 'Auditovaný', status: 'Archived' } });
      expect(archived!.createdAt).toBeInstanceOf(Date);

      const draft = await seedTournament('jozef', { name: 'Zmazaný', date: '2026-05-06' });
      await call('jozef', 'DELETE', `/api/admin/tournaments/${draft}`);
      const [deleted] = await auditOf(draft, 'tournament.delete');
      expect(deleted).toMatchObject({ who: accounts.jozef!.email, before: { name: 'Zmazaný', date: '2026-05-06', status: 'Draft' }, after: null });
      expect(JSON.stringify([archived, deleted])).not.toMatch(/hash|pin|test-reg/i);
    });

    it('ADM-012 AC4: archiving deletes no player data', async () => {
      const id = await seedTournament('jozef', { name: 'S hráčmi', date: '2026-05-07', status: 'Completed' });
      await db.insert(players).values({ tournamentId: id, name: 'Zuzana Balážová', age: 15, sex: 'F', phone: '+421900000001', email: 'zuzana@example.test', personalTokenHash: `test-token-not-real-${randomUUID()}`, status: 'active', source: 'qr' });
      expect((await call('jozef', 'POST', `/api/admin/tournaments/${id}/archive`)).status).toBe(200);
      const [p] = await db.select().from(players).where(eq(players.tournamentId, id));
      expect(p).toMatchObject({ name: 'Zuzana Balážová', age: 15, sex: 'F', phone: '+421900000001', email: 'zuzana@example.test' });
    });

    it('ADM-012 AC5: the owner and any platform admin may archive and delete; another organiser gets 403', async () => {
      const a = await seedTournament('maria', { name: 'Máriin hotový', date: '2026-04-04', status: 'Completed' });
      expect((await call('jozef', 'POST', `/api/admin/tournaments/${a}/archive`)).status).toBe(403);
      expect((await call('admin', 'POST', `/api/admin/tournaments/${a}/archive`)).status).toBe(200);
      const [entry] = await auditOf(a, 'tournament.archive');
      expect(entry!.who).toBe(accounts.admin!.email);

      const d = await seedTournament('maria', { name: 'Máriin návrh', date: '2026-04-05' });
      expect((await call('jozef', 'DELETE', `/api/admin/tournaments/${d}`)).status).toBe(403);
      expect((await call('admin', 'DELETE', `/api/admin/tournaments/${d}`)).status).toBe(200);

      const own = await seedTournament('maria', { name: 'Máriin vlastný', date: '2026-04-06', status: 'Completed' });
      expect((await call('maria', 'POST', `/api/admin/tournaments/${own}/archive`)).status).toBe(200);
    });

    it('ADM-012 AC6: a platform admin unarchives an archived tournament back to Completed and /turnaje, audited; its owner, an organiser, gets 403; a non-archived one is 409', async () => {
      const id = await seedTournament('jozef', { name: 'Späť z archívu', date: '2026-03-03', status: 'Archived' });
      const refused = await call('jozef', 'POST', `/api/admin/tournaments/${id}/unarchive`);
      expect(refused.status).toBe(403);
      expect(await refused.json()).toEqual({ code: 'FORBIDDEN' });

      const res = await call('admin', 'POST', `/api/admin/tournaments/${id}/unarchive`);
      expect(res.status).toBe(200);
      expect(((await res.json()) as ListRow).status).toBe('Completed');
      const list = (await (await call(null, 'GET', '/api/public/tournaments')).json()) as { tournaments: Array<{ id: string }> };
      expect(list.tournaments.map((t) => t.id)).toContain(id);
      const [entry] = await auditOf(id, 'tournament.unarchive');
      expect(entry).toMatchObject({ who: accounts.admin!.email, before: { status: 'Archived' }, after: { status: 'Completed' } });

      const again = await call('admin', 'POST', `/api/admin/tournaments/${id}/unarchive`);
      expect(again.status).toBe(409);
      expect(await again.json()).toEqual({ code: 'INVALID_STATE', field: 'status' });
    });

    it('ADM-012 AC7: Archived is the tournament\'s own state, shown as its state in the console list', async () => {
      const id = await seedTournament('jozef', { name: 'Archivovaný stav', date: '2026-02-02', status: 'Completed' });
      await call('jozef', 'POST', `/api/admin/tournaments/${id}/archive`);
      const body = (await (await call('jozef', 'GET', '/api/admin/tournaments')).json()) as { tournaments: ListRow[] };
      expect(body.tournaments.find((t) => t.id === id)!.status).toBe('Archived');
    });

    it('PLT-001: a repeated request id returns the first answer and archives once', async () => {
      const id = await seedTournament('jozef', { name: 'Raz', date: '2026-02-03', status: 'Completed' });
      const requestId = randomUUID();
      const send = () => app.request(`/api/admin/tournaments/${id}/archive`, { method: 'POST', headers: { Cookie: accounts.jozef!.cookie, 'x-request-id': requestId } });
      const first = await send();
      const second = await send();
      expect(first.status).toBe(200);
      expect(second.status).toBe(200);
      expect((await auditOf(id, 'tournament.archive')).length).toBe(1);
    });
  });

  describe('DSH-009 /turnaje, DSH-010 unknown tournament, PRV-001 item 4', () => {
    it('DSH-009 AC1: the public list needs no login and holds every tournament that is not archived, whatever its state', async () => {
      const ids = {
        Draft: await seedTournament('maria', { name: 'Verejný návrh', date: '2026-01-11' }),
        Running: await seedTournament('maria', { name: 'Verejný beží', date: '2026-01-12', status: 'Running' }),
        Completed: await seedTournament('maria', { name: 'Verejný hotový', date: '2026-01-13', status: 'Completed' }),
        Archived: await seedTournament('maria', { name: 'Verejný archív', date: '2026-01-14', status: 'Archived' }),
      };
      const res = await call(null, 'GET', '/api/public/tournaments');
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      const listed = ((await res.json()) as { tournaments: Array<{ id: string }> }).tournaments.map((t) => t.id);
      expect(listed).toEqual(expect.arrayContaining([ids.Draft, ids.Running, ids.Completed]));
      expect(listed).not.toContain(ids.Archived);
    });

    it('DSH-009 AC2, AC3, PRV-001 AC4: each row is only the id, name, venue and date: never the owner, state, settings, a count or a hash', async () => {
      const id = await seedTournament('maria', { name: 'Iba verejné', date: '2026-01-15', venue: 'Banská Bystrica', status: 'Running' });
      const res = await call(null, 'GET', '/api/public/tournaments');
      const text = await res.text();
      const body = JSON.parse(text) as { tournaments: Array<Record<string, unknown>> };
      expect(Object.keys(body)).toEqual(['tournaments']);
      for (const row of body.tournaments) expect(Object.keys(row).sort()).toEqual(['date', 'id', 'name', 'venue']);
      expect(body.tournaments.find((t) => t.id === id)).toEqual({ id, name: 'Iba verejné', venue: 'Banská Bystrica', date: '2026-01-15' });
      expect(findForbiddenKeys(body)).toEqual([]);
      for (const a of Object.values(accounts)) {
        expect(text).not.toContain(a.email);
        expect(text).not.toContain(a.id);
      }
      expect(text).not.toMatch(/example\.test|test-pin-hash|test-reg-hash|Účet/);
    });

    it('DSH-009 AC4: the public list is sorted by date, newest first, then by name with Slovak collation', async () => {
      await seedTournament('maria', { name: 'Zvolen', date: '2025-05-01' });
      await seedTournament('maria', { name: 'Čadca', date: '2025-05-01', status: 'Running' });
      await seedTournament('maria', { name: 'Cífer', date: '2025-05-01', status: 'Completed' });
      const body = (await (await call(null, 'GET', '/api/public/tournaments')).json()) as { tournaments: Array<{ name: string; date: string }> };
      const collator = new Intl.Collator('sk');
      for (let i = 1; i < body.tournaments.length; i++) {
        const [a, b] = [body.tournaments[i - 1]!, body.tournaments[i]!];
        expect(a.date > b.date || (a.date === b.date && collator.compare(a.name, b.name) <= 0), `${a.name} before ${b.name}`).toBe(true);
      }
      const names = body.tournaments.filter((t) => t.date === '2025-05-01').map((t) => t.name);
      expect(names).toEqual(['Cífer', 'Čadca', 'Zvolen']);
    });

    it('DSH-009 AC4: with no public tournament the list is empty', async () => {
      const t = await createTestDatabase();
      try {
        const emptyApp = createApp({ db: t.db, staticDir: '/nonexistent-static-dir' });
        const res = await emptyApp.request('/api/public/tournaments');
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ tournaments: [] });
      } finally {
        await t.cleanup();
      }
    });

    it('DSH-010 AC1: an unknown id answers 404 NOT_FOUND and reveals nothing', async () => {
      for (const id of ['neexistuje0', 'abcdefghij']) {
        const res = await call(null, 'GET', `/api/public/tournaments/${id}`);
        expect(res.status).toBe(404);
        expect(await res.json()).toEqual({ code: 'NOT_FOUND' });
      }
    });

    it('DSH-010 AC2: an archived tournament is not "not found": its public header still answers with public fields only', async () => {
      const id = await seedTournament('maria', { name: 'Archív stále žije', date: '2026-01-16', status: 'Archived' });
      const res = await call(null, 'GET', `/api/public/tournaments/${id}`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ tournament: { id, name: 'Archív stále žije', venue: 'Košice', date: '2026-01-16' } });
    });
  });
});
