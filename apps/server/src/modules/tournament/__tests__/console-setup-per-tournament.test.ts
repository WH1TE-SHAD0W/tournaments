import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../app.js';
import type { Db } from '../../../lib/db.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { auditEntries } from '../../audit/schema.js';
import { createAuth } from '../../auth/auth.js';
import { user, type ApprovalStatus, type UserRole } from '../../auth/schema.js';
import { tournaments, type TournamentStatus } from '../schema.js';

/** Fresh secrets and addresses per run: no fixed password in the repository. */
const pw = () => `pw-${randomUUID()}`;
const email = (label: string) => `${label}.${randomUUID().slice(0, 8)}@example.test`;

interface SetupView { name: string; date: string; venue: string; status: TournamentStatus; version: string; registrationOpen: boolean }

describe('The setup routes act on the chosen tournament (ADM-011 items 3 to 5, #1033)', () => {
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

  const call = (who: string, method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Cookie: accounts[who]!.cookie,
        ...(method !== 'GET' ? { 'x-request-id': randomUUID() } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  async function seedTournament(ownerKey: string, fields: { name: string; date: string; status?: TournamentStatus }) {
    const id = `t${randomUUID().replace(/-/g, '').slice(0, 9)}`;
    await db.insert(tournaments).values({
      id, name: fields.name, date: fields.date, venue: 'Prešov', status: fields.status ?? 'Draft',
      settings: '{}', refereePinHash: `test-pin-hash-not-real-${randomUUID()}`, ownerId: accounts[ownerKey]!.id,
    });
    return id;
  }

  const rowOf = async (id: string) => (await db.select().from(tournaments).where(eq(tournaments.id, id)))[0]!;

  beforeAll(async () => {
    ({ db, cleanup } = await createTestDatabase());
    app = createApp({ db, staticDir: '/nonexistent-static-dir' });
    await account('admin', 'platform_admin', 'approved');
    await account('jozef', 'organiser', 'approved');
    await account('maria', 'organiser', 'approved');
    // An older tournament sorts first, so it is the "current" one the old fixed routes act on.
    await db.insert(tournaments).values({
      id: '0000current', name: 'Starý turnaj', date: '2026-01-01', venue: 'Trnava', status: 'Draft',
      settings: '{}', refereePinHash: `test-pin-hash-not-real-${randomUUID()}`, ownerId: accounts.admin!.id,
    });
  });

  afterAll(async () => {
    await cleanup?.();
  });

  it('ADM-011 AC3: GET /api/admin/t/:id/tournament reads the chosen tournament, not the current one', async () => {
    const id = await seedTournament('jozef', { name: 'Jozefov turnaj', date: '2026-11-02' });
    const res = await call('jozef', 'GET', `/api/admin/t/${id}/tournament`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as SetupView;
    expect(body).toMatchObject({ name: 'Jozefov turnaj', date: '2026-11-02', venue: 'Prešov', status: 'Draft', registrationOpen: false });
    expect(JSON.stringify(body)).not.toMatch(/hash/i);
  });

  it('ADM-011 AC3, AC5: PATCH changes only the chosen tournament, and its audit entry belongs to that tournament', async () => {
    const id = await seedTournament('jozef', { name: 'Pred zmenou', date: '2026-11-04' });
    const current = await rowOf('0000current');
    const { version } = (await (await call('jozef', 'GET', `/api/admin/t/${id}/tournament`)).json()) as SetupView;

    const res = await call('jozef', 'PATCH', `/api/admin/t/${id}/tournament`, { name: 'Po zmene', expectedVersion: version });
    expect(res.status).toBe(200);
    expect(((await res.json()) as SetupView).name).toBe('Po zmene');
    expect((await rowOf(id)).name).toBe('Po zmene');
    expect(await rowOf('0000current')).toEqual(current);

    const entries = await db.select().from(auditEntries).where(and(eq(auditEntries.what, 'tournament.update'), eq(auditEntries.tournamentId, id)));
    expect(entries).toHaveLength(1);
    expect(entries[0]!.who).toBe(accounts.jozef!.email);
  });

  it('ADM-011 AC3, AC5: a PIN change, start and complete act on the chosen tournament and are audited with it', async () => {
    const id = await seedTournament('jozef', { name: 'Štart a koniec', date: '2026-11-05' });
    const pinBefore = (await rowOf(id)).pinVersion;

    expect((await call('jozef', 'PATCH', `/api/admin/t/${id}/tournament`, { refereePin: '4826' })).status).toBe(200);
    expect((await rowOf(id)).pinVersion).toBe(pinBefore + 1);

    const start = await call('jozef', 'POST', `/api/admin/t/${id}/tournament/start`);
    expect(start.status).toBe(200);
    expect((await rowOf(id)).status).toBe('Running');
    expect((await rowOf('0000current')).status).toBe('Draft');

    expect((await call('jozef', 'POST', `/api/admin/t/${id}/tournament/complete`)).status).toBe(200);
    expect((await rowOf(id)).status).toBe('Completed');

    const whats = (await db.select({ what: auditEntries.what }).from(auditEntries).where(eq(auditEntries.tournamentId, id))).map((e) => e.what);
    expect(whats).toEqual(expect.arrayContaining(['tournament.update', 'tournament.referee_pin_change', 'tournament.start', 'tournament.complete']));
  });

  it("ADM-011 AC4: another organiser's read, change, start and complete answer 403 FORBIDDEN and change nothing", async () => {
    const id = await seedTournament('jozef', { name: 'Len Jozefov', date: '2026-11-06' });
    const before = await rowOf(id);
    for (const [method, path, body] of [
      ['GET', `/api/admin/t/${id}/tournament`, undefined],
      ['PATCH', `/api/admin/t/${id}/tournament`, { name: 'Cudzí zásah' }],
      ['POST', `/api/admin/t/${id}/tournament/start`, undefined],
      ['POST', `/api/admin/t/${id}/tournament/complete`, undefined],
    ] as const) {
      const res = await call('maria', method, path, body);
      expect(res.status, `${method} ${path}`).toBe(403);
      const text = await res.text();
      expect(JSON.parse(text)).toEqual({ code: 'FORBIDDEN' });
      expect(text).not.toContain('Len Jozefov');
    }
    expect(await rowOf(id)).toEqual(before);
  });

  it('ADM-011 AC3, ADM-010 AC1: a platform admin reads and changes any tournament under its id', async () => {
    const id = await seedTournament('maria', { name: 'Máriin turnaj', date: '2026-11-07' });
    expect((await call('admin', 'GET', `/api/admin/t/${id}/tournament`)).status).toBe(200);
    expect((await call('admin', 'PATCH', `/api/admin/t/${id}/tournament`, { venue: 'Poprad' })).status).toBe(200);
    expect((await rowOf(id)).venue).toBe('Poprad');
  });
});
