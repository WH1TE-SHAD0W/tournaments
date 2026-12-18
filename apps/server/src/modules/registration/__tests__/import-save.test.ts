import { describe, it, expect } from 'vitest';
import pkg from 'pg';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { getOrCreateTournament, updateTournamentDetails } from '../../tournament/service.js';
import { auditEntries } from '../../audit/schema.js';
import { idempotencyRequests } from '../../idempotency/schema.js';
import { ENCRYPTED_PREFIX } from '../../idempotency/crypto.js';
import { players } from '../schema.js';
import { addPlayerByHand, registerPlayer, editPlayer, executeBulkImport, previewBulkImport, acceptPlayer } from '../service.js';

type TestDb = Awaited<ReturnType<typeof createTestDatabase>>;

async function setCap(db: TestDb['db'], settings: Record<string, unknown>) {
  await getOrCreateTournament(db);
  await updateTournamentDetails(db, { settings: JSON.stringify(settings) });
}

async function holdRegistrationLock(connectionString: string) {
  const client = new pkg.Client({ connectionString });
  await client.connect();
  await client.query('BEGIN');
  await client.query("select pg_advisory_xact_lock(hashtext('players.duplicate-check'))");
  return client;
}

async function waitForBlockedLock(db: TestDb['db']) {
  for (let i = 0; i < 100; i++) {
    const res = await db.execute(`select 1 from pg_locks where locktype = 'advisory' and not granted` as never);
    if ((res as unknown as { rows: unknown[] }).rows.length > 0) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('no session waiting for the registration lock');
}

describe('REG-007 AC2-3: saving an import', () => {
  it('REG-007 AC3: one transaction, one audit entry with counts only and no personal data', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      await addPlayerByHand(db, { name: 'Ján Novák', age: 30, sex: 'M' });
      const before = (await db.select().from(auditEntries)).length;
      const result = await executeBulkImport(
        db,
        ['Meno;Vek;Pohlavie', 'jan novak;30;muž', 'Eva Kráľová;28;žena', 'Eva Kráľová;28;Ž', 'Zlý;x;M'].join('\n'),
      );
      expect(result).toEqual({ importedCount: 3, duplicateCount: 2, waitlistedCount: 0, errors: [{ rowNumber: 5, reason: 'AGE_INVALID' }] });
      const audits = (await db.select().from(auditEntries)).slice(before);
      expect(audits).toHaveLength(1);
      expect(audits[0].what).toBe('player.import');
      expect(JSON.stringify(audits[0])).not.toMatch(/Nov|Eva|jan|Zl/i);
      expect(audits[0].after).toEqual({ importedCount: 3, duplicateCount: 2, waitlistedCount: 0, skippedCount: 1, parentConfirmed: false, underSixteenImported: 0 });
      const rows = await db.select().from(players);
      expect(rows.filter((p) => p.isDuplicate)).toHaveLength(2);
    } finally {
      await cleanup();
    }
  });

  it('REG-007 AC2: the import waits for the registration lock before reading anything (held from a second connection)', async () => {
    const { db, connectionString, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const holder = await holdRegistrationLock(connectionString);
      let done = false;
      const pending = executeBulkImport(db, 'Peter Malý,30,M').then((r) => {
        done = true;
        return r;
      });
      await waitForBlockedLock(db);
      expect(done).toBe(false);
      expect(await db.select().from(players)).toHaveLength(0);
      await holder.query('COMMIT');
      await holder.end();
      expect((await pending).importedCount).toBe(1);
    } finally {
      await cleanup();
    }
  });

  it('REG-007 AC2 & REG-005 AC1: the cap applies to an import: waitlist when enabled, otherwise REGISTRATION_FULL rows are skipped', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await setCap(db, { playerCap: 2, waitlistEnabled: true });
      await addPlayerByHand(db, { name: 'Ján Novák', age: 30, sex: 'M' });
      const withList = await executeBulkImport(db, ['Peter Malý,31,M', 'Eva Kráľová,28,F', 'Lucia Szabová,29,F'].join('\n'));
      expect(withList).toMatchObject({ importedCount: 3, waitlistedCount: 2, errors: [] });
      expect((await db.select().from(players)).filter((p) => p.status === 'active')).toHaveLength(2);
    } finally {
      await cleanup();
    }
    const second = await createTestDatabase();
    try {
      await setCap(second.db, { playerCap: 2, waitlistEnabled: false });
      const res = await executeBulkImport(second.db, ['Peter Malý,31,M', 'Eva Kráľová,28,F', 'Lucia Szabová,29,F'].join('\n'));
      expect(res.importedCount).toBe(2);
      expect(res.errors).toEqual([{ rowNumber: 3, reason: 'REGISTRATION_FULL' }]);
      expect(await second.db.select().from(players)).toHaveLength(2);
    } finally {
      await second.cleanup();
    }
  });

  it('REG-007 AC2 & REG-002 AC6: under-16 rows need the admin parent confirmation, in preview and save', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const rows = await previewBulkImport(db, 'Mário Tóth,12,M\nPeter Malý,30,M');
      expect(rows.map((r) => [r.status, r.reason])).toEqual([['invalid', 'PARENT_CONFIRMATION_REQUIRED'], ['valid', undefined]]);
      const refused = await executeBulkImport(db, 'Mário Tóth,12,M');
      expect(refused).toMatchObject({ importedCount: 0, errors: [{ rowNumber: 1, reason: 'PARENT_CONFIRMATION_REQUIRED' }] });
      const ok = await executeBulkImport(db, 'Mário Tóth,12,M', 'admin@tournaments.sk', { parentConfirmed: true });
      expect(ok.importedCount).toBe(1);
    } finally {
      await cleanup();
    }
  });

  it('REG-007 AC2: separators need at least 3 cells, an opening quote may follow spaces, a lone surrogate is NAME_INVALID, an unreadable age is shown', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const rows = await previewBulkImport(
        db,
        [
          'Novák; Ján,30,M', // semicolon gives 2 cells only -> comma wins
          '  "Kováč, Peter";31;M', // spaces before the opening quote
          'Lone \uD800 Name,32,M', // unpaired surrogate
          'Eva Kráľová,dvadsať,F', // unreadable age
        ].join('\n'),
      );
      expect(rows[0]).toMatchObject({ status: 'valid', name: 'Novák; Ján' });
      expect(rows[1]).toMatchObject({ status: 'valid', name: 'Kováč, Peter' });
      expect(rows[2]).toMatchObject({ status: 'invalid', reason: 'NAME_INVALID' });
      expect(rows[3]).toMatchObject({ status: 'invalid', reason: 'AGE_INVALID', age: null, ageText: 'dvadsať' });
    } finally {
      await cleanup();
    }
  });

  it('REG-007 AC3 & PLT-001 AC2: an import that fails inside its transaction saves nobody and keeps no reply; the same request id sent again saves everyone once', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const content = 'Peter Malý,31,M\nEva Kráľová,28,F';
      await db.execute(`create function fail_import_audit() returns trigger language plpgsql as $$ begin raise exception 'audit failed'; end $$` as never);
      await db.execute(`create trigger fail_import_audit before insert on audit_entries for each row when (new.what = 'player.import') execute function fail_import_audit()` as never);

      await expect(executeBulkImport(db, content, 'admin@tournaments.sk', { requestId: 'req-import-fails' })).rejects.toThrow();
      expect(await db.select().from(players)).toHaveLength(0);
      expect(await db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, 'req-import-fails'))).toHaveLength(0);

      await db.execute(`drop trigger fail_import_audit on audit_entries` as never);
      const ok = await executeBulkImport(db, content, 'admin@tournaments.sk', { requestId: 'req-import-fails' });
      expect(ok.importedCount).toBe(2);
      expect(await db.select().from(players)).toHaveLength(2);
      const again = await executeBulkImport(db, content, 'admin@tournaments.sk', { requestId: 'req-import-fails' });
      expect(again).toEqual(ok);
      expect(await db.select().from(players)).toHaveLength(2);
    } finally {
      await cleanup();
    }
  });

  it('REG-007 AC3 & PLT-001 AC2: a repeated request id (also two at once) imports once; the stored answer holds counts only', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const content = 'Peter Malý,31,M\nEva Kráľová,28,F';
      const [a, b] = await Promise.all([
        executeBulkImport(db, content, 'admin@tournaments.sk', { requestId: 'req-import-same' }),
        executeBulkImport(db, content, 'admin@tournaments.sk', { requestId: 'req-import-same' }),
      ]);
      expect(a).toEqual(b);
      expect(a.importedCount).toBe(2);
      const again = await executeBulkImport(db, content, 'admin@tournaments.sk', { requestId: 'req-import-same' });
      expect(again).toEqual(a);
      expect(await db.select().from(players)).toHaveLength(2);
      expect((await db.select().from(auditEntries)).filter((e) => e.what === 'player.import')).toHaveLength(1);
      const [stored] = await db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, 'req-import-same'));
      // Without decrypting: a base64url body cannot hold a space, a quote or a brace, so a plain-text
      // reply (JSON, with the full names' diacritics and spaces) fails here every time. No chance involved.
      expect(stored.responseBody.startsWith(ENCRYPTED_PREFIX)).toBe(true);
      expect(stored.responseBody.slice(ENCRYPTED_PREFIX.length)).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(stored.responseBody).not.toContain('Peter Malý');
      expect(stored.responseBody).not.toContain('Eva Kráľová');
    } finally {
      await cleanup();
    }
  });
});

describe('REG-007 AC3 & PLT-001 AC2: the import route stores its reply with checkAndStore', () => {
  it('REG-007 AC3 & PLT-001 AC2: a repeat returns the first result and adds nobody, the stored row is not readable, the same id on another route is refused', async () => {
    const oldDbUrl = process.env.DATABASE_URL;
    const { db, connectionString, cleanup } = await createTestDatabase();
    try {
      process.env.DATABASE_URL = connectionString;
      await getOrCreateTournament(db);
      const auth = createAuth(db);
      await auth.api.signUpEmail({ body: { email: 'admin@example.test', password: 'Password123!', name: 'Admin User' }, asResponse: false });
      await db.update(user).set({ role: 'platform_admin', emailVerified: true }).where(eq(user.email, 'admin@example.test'));
      const signIn = await auth.api.signInEmail({ body: { email: 'admin@example.test', password: 'Password123!' }, asResponse: true });
      const cookie = signIn.headers.get('set-cookie') || '';
      const app = createApp({ db });
      const post = (path: string, id: string, body?: unknown) =>
        app.request(path, {
          method: 'POST',
          headers: { Cookie: cookie, 'Content-Type': 'application/json', 'X-Request-Id': id },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      const importUrl = '/api/admin/players/import/execute';
      const content = 'Peter Malý,31,M\nEva Kráľová,28,F';

      const first = await post(importUrl, 'req-imp-route-1', { content });
      expect(first.status).toBe(201);
      const firstText = await first.text();
      expect(JSON.parse(firstText).importedCount).toBe(2);

      const repeat = await post(importUrl, 'req-imp-route-1', { content });
      expect(repeat.status).toBe(201);
      expect(repeat.headers.get('X-Idempotent-Replay')).toBe('true');
      expect(await repeat.text()).toBe(firstText);
      expect(await db.select().from(players)).toHaveLength(2);
      expect((await db.select().from(auditEntries)).filter((e) => e.what === 'player.import')).toHaveLength(1);

      const [stored] = await db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, 'req-imp-route-1'));
      expect(stored.responseBody.startsWith(ENCRYPTED_PREFIX)).toBe(true);
      expect(stored.responseBody).not.toContain('importedCount');

      const other = await post(`/api/admin/players/${'00000000-0000-0000-0000-000000000000'}/accept`, 'req-imp-route-1');
      expect(other.status).toBe(409);
      expect(await other.json()).toMatchObject({ code: 'CONFLICT' });
      expect(await db.select().from(players)).toHaveLength(2);
    } finally {
      if (oldDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = oldDbUrl;
      await cleanup();
    }
  });
});

describe('REG-005 AC2: accepting a pending or waitlisted player', () => {
  it('REG-005 AC2: sets active in the pool, audited with statuses only; unknown, withdrawn, already accepted and full cap are answered correctly', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await setCap(db, { playerCap: 1, waitlistEnabled: true, approvalMode: true });
      const mk = async (name: string, status: 'pending' | 'waitlist' | 'withdrawn' | 'active') => {
        const r = await addPlayerByHand(db, { name, age: 30, sex: 'M' });
        await db.update(players).set({ status }).where(eq(players.id, r.player.id));
        return r.player.id;
      };
      const pending = await mk('Peter Malý', 'pending');
      const gone = await mk('Ján Varga', 'withdrawn');

      expect(await acceptPlayer(db, '00000000-0000-0000-0000-000000000000')).toBeNull();
      await expect(acceptPlayer(db, gone)).rejects.toMatchObject({ status: 409, code: 'INVALID_STATE' });

      const before = (await db.select().from(auditEntries)).length;
      expect(await acceptPlayer(db, pending)).toEqual({ id: pending, status: 'active' });
      const [row] = await db.select().from(players).where(eq(players.id, pending));
      expect(row.status).toBe('active');
      expect(row.divisionId).toBeNull();
      const audits = (await db.select().from(auditEntries)).slice(before);
      expect(audits).toHaveLength(1);
      expect(audits[0]).toMatchObject({ what: 'player.accept', playerId: pending, before: { status: 'pending' }, after: { status: 'active' } });
      expect(JSON.stringify(audits[0])).not.toMatch(/Peter|Mal/);

      // accepted already: unchanged, nothing audited
      expect(await acceptPlayer(db, pending)).toEqual({ id: pending, status: 'active' });
      expect((await db.select().from(auditEntries)).length).toBe(before + 1);

      // the cap (1) is now full
      const waiting = await mk('Eva Kráľová', 'waitlist');
      await expect(acceptPlayer(db, waiting)).rejects.toMatchObject({ status: 409, code: 'REGISTRATION_FULL' });
      expect((await db.select().from(players).where(eq(players.id, waiting)))[0].status).toBe('waitlist');
    } finally {
      await cleanup();
    }
  });

  it('REG-005 AC2: accepting waits for the registration lock before reading the cap (held from a second connection)', async () => {
    const { db, connectionString, cleanup } = await createTestDatabase();
    try {
      await setCap(db, { playerCap: 1, waitlistEnabled: true });
      const r = await addPlayerByHand(db, { name: 'Peter Malý', age: 30, sex: 'M' });
      await db.update(players).set({ status: 'waitlist' }).where(eq(players.id, r.player.id));
      const holder = await holdRegistrationLock(connectionString);
      let done = false;
      const pending = acceptPlayer(db, r.player.id).then((x) => {
        done = true;
        return x;
      });
      await waitForBlockedLock(db);
      expect(done).toBe(false);
      await holder.query('COMMIT');
      await holder.end();
      expect(await pending).toEqual({ id: r.player.id, status: 'active' });
    } finally {
      await cleanup();
    }
  });

  it('REG-005 AC2 & PLT-001 AC1, AC2: POST /api/admin/players/:id/accept needs an admin (401), validates the id (400), 404 for unknown, replays a repeated request id', async () => {
    const oldDbUrl = process.env.DATABASE_URL;
    const { db, connectionString, cleanup } = await createTestDatabase();
    try {
      process.env.DATABASE_URL = connectionString;
      await getOrCreateTournament(db);
      const auth = createAuth(db);
      await auth.api.signUpEmail({ body: { email: 'admin@example.test', password: 'Password123!', name: 'Admin User' }, asResponse: false });
      await db.update(user).set({ role: 'platform_admin', emailVerified: true }).where(eq(user.email, 'admin@example.test'));
      const signIn = await auth.api.signInEmail({ body: { email: 'admin@example.test', password: 'Password123!' }, asResponse: true });
      const cookie = signIn.headers.get('set-cookie') || '';
      expect(cookie).not.toBe('');
      const app = createApp({ db });
      const r = await addPlayerByHand(db, { name: 'Peter Malý', age: 30, sex: 'M', email: 'peter@example.test' });
      await db.update(players).set({ status: 'pending' }).where(eq(players.id, r.player.id));
      const url = `/api/admin/players/${r.player.id}/accept`;
      const call = (path: string, id: string, withCookie = true) =>
        app.request(path, { method: 'POST', headers: { ...(withCookie ? { Cookie: cookie } : {}), 'X-Request-Id': id } });

      expect((await call(url, 'req-acc-0', false)).status).toBe(401);
      expect((await call('/api/admin/players/not-a-uuid/accept', 'req-acc-1')).status).toBe(400);
      expect((await call('/api/admin/players/00000000-0000-0000-0000-000000000000/accept', 'req-acc-2')).status).toBe(404);
      const ok = await call(url, 'req-acc-3');
      expect(ok.status).toBe(200);
      const text = await ok.text();
      expect(JSON.parse(text)).toEqual({ player: { id: r.player.id, status: 'active' } });
      expect(text).not.toMatch(/peter|example/i);
      const replay = await call(url, 'req-acc-3');
      expect(replay.headers.get('X-Idempotent-Replay')).toBe('true');
      expect(await replay.text()).toBe(text);
    } finally {
      if (oldDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = oldDbUrl;
      await cleanup();
    }
  });
});

describe('REG-002 AC1: edit keeps older contact data editable', () => {
  it('REG-002 AC1: a changed phone or email must meet the limits; an unchanged older value sent back is accepted', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const added = await addPlayerByHand(db, { name: 'Peter Malý', age: 30, sex: 'M' });
      // older data that would not pass today's limits
      await db.update(players).set({ phone: '123', email: 'old-address' }).where(eq(players.id, added.player.id));

      const unchanged = await editPlayer(db, added.player.id, { name: 'Peter Malý ml.', phone: '123', email: 'old-address' });
      expect(unchanged).toMatchObject({ name: 'Peter Malý ml.', phone: '123', email: 'old-address' });

      await expect(editPlayer(db, added.player.id, { phone: '12345' })).rejects.toMatchObject({ status: 400, field: 'phone' });
      await expect(editPlayer(db, added.player.id, { phone: '0900 abc 123' })).rejects.toMatchObject({ status: 400, field: 'phone' });
      await expect(editPlayer(db, added.player.id, { email: 'not-an-email' })).rejects.toMatchObject({ status: 400, field: 'email' });
      await expect(editPlayer(db, added.player.id, { email: `${'a'.repeat(250)}@example.test` })).rejects.toMatchObject({ status: 400, field: 'email' });

      const changed = await editPlayer(db, added.player.id, { phone: '+421 900 123 456', email: 'peter@example.test' });
      expect(changed).toMatchObject({ phone: '+421 900 123 456', email: 'peter@example.test' });
    } finally {
      await cleanup();
    }
  });
});

describe('REG-005 AC2 & REG-007: locks, cap and import review fixes', () => {
  it('REG-005 AC2: accept reads the player under a row lock, so a withdrawal held open on a second connection is not overwritten', async () => {
    const { db, connectionString, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const r = await addPlayerByHand(db, { name: 'Peter Malý', age: 30, sex: 'M' });
      await db.update(players).set({ status: 'pending' }).where(eq(players.id, r.player.id));
      const other = new pkg.Client({ connectionString });
      await other.connect();
      await other.query('BEGIN');
      await other.query("UPDATE players SET status = 'withdrawn' WHERE id = $1", [r.player.id]);
      let done = false;
      const outcome = acceptPlayer(db, r.player.id).then(
        () => { done = true; return null; },
        (e: unknown) => { done = true; return e; },
      );
      for (let i = 0; i < 100; i++) {
        const res = (await db.execute(`select 1 from pg_locks where not granted and locktype in ('transactionid','tuple')` as never)) as unknown as { rows: unknown[] };
        if (res.rows.length > 0) break;
        await new Promise((x) => setTimeout(x, 50));
      }
      expect(done).toBe(false);
      await other.query('COMMIT');
      await other.end();
      expect(await outcome).toMatchObject({ status: 409, code: 'INVALID_STATE' });
      expect((await db.select().from(players).where(eq(players.id, r.player.id)))[0].status).toBe('withdrawn');
    } finally {
      await cleanup();
    }
  });

  it('REG-005 AC2: two accepts at once: the same player once; with a cap of 1 and two waiting players exactly one becomes active', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await setCap(db, { playerCap: 1, waitlistEnabled: true });
      const mk = async (name: string) => {
        const r = await addPlayerByHand(db, { name, age: 30, sex: 'M' });
        await db.update(players).set({ status: 'waitlist' }).where(eq(players.id, r.player.id));
        return r.player.id;
      };
      const a = await mk('Peter Malý');
      const b = await mk('Eva Kráľová');
      const before = (await db.select().from(auditEntries)).length;
      const same = await Promise.all([acceptPlayer(db, a), acceptPlayer(db, a)]);
      expect(same.map((x) => x?.status)).toEqual(['active', 'active']);
      expect((await db.select().from(auditEntries)).length).toBe(before + 1);
      await db.update(players).set({ status: 'waitlist' }).where(eq(players.id, a));
      const results = await Promise.allSettled([acceptPlayer(db, a), acceptPlayer(db, b)]);
      expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
      expect(results.filter((x) => x.status === 'rejected')).toHaveLength(1);
      expect((await db.select().from(players)).filter((p) => p.status === 'active')).toHaveLength(1);
    } finally {
      await cleanup();
    }
  });

  it('REG-005 AC1: a registration reads the player cap only after the registration lock (players added meanwhile are counted)', async () => {
    const { db, connectionString, cleanup } = await createTestDatabase();
    try {
      await setCap(db, { playerCap: 2, waitlistEnabled: true });
      const holder = new pkg.Client({ connectionString });
      await holder.connect();
      await holder.query('BEGIN');
      await holder.query("select pg_advisory_xact_lock(hashtext('players.duplicate-check'))");
      const pending = registerPlayer(db, { name: 'Lucia Szabová', age: 29, sex: 'F' });
      for (let i = 0; i < 100; i++) {
        const res = (await db.execute(`select 1 from pg_locks where locktype = 'advisory' and not granted` as never)) as unknown as { rows: unknown[] };
        if (res.rows.length > 0) break;
        await new Promise((x) => setTimeout(x, 50));
      }
      // while it waits, an import (as the lock holder) fills the cap
      await holder.query("INSERT INTO players (tournament_id, name, age, sex, status, source, personal_token_hash) VALUES ((SELECT id FROM tournaments ORDER BY id LIMIT 1), 'Peter Malý', 31, 'M', 'active', 'admin', 'hash-1-not-real'), ((SELECT id FROM tournaments ORDER BY id LIMIT 1), 'Eva Kráľová', 28, 'F', 'active', 'admin', 'hash-2-not-real')");
      await holder.query('COMMIT');
      await holder.end();
      expect((await pending).player.status).toBe('waitlist');
    } finally {
      await cleanup();
    }
  });

  it('REG-002 AC1: an empty phone or email clears it, a stored value is the trimmed one, and active is refused for a pending or waitlisted player (use accept)', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const added = await addPlayerByHand(db, { name: 'Peter Malý', age: 30, sex: 'M', phone: '+421 900 123 456', email: 'peter@example.test' });
      const trimmed = await editPlayer(db, added.player.id, { phone: '  0900 123 456  ', email: '  peter2@example.test ' });
      expect(trimmed).toMatchObject({ phone: '0900 123 456', email: 'peter2@example.test' });
      const cleared = await editPlayer(db, added.player.id, { phone: '', email: '   ' });
      expect(cleared).toMatchObject({ phone: null, email: null });

      await db.update(players).set({ status: 'pending' }).where(eq(players.id, added.player.id));
      await expect(editPlayer(db, added.player.id, { status: 'active' })).rejects.toMatchObject({ status: 409, code: 'INVALID_STATE', field: 'status' });
      await db.update(players).set({ status: 'waitlist' }).where(eq(players.id, added.player.id));
      await expect(editPlayer(db, added.player.id, { status: 'active' })).rejects.toMatchObject({ code: 'INVALID_STATE' });
      expect((await db.select().from(players).where(eq(players.id, added.player.id)))[0].status).toBe('waitlist');
      // other status changes still work; a withdrawal is refused here (DIV-009: only the withdraw route withdraws)
      await expect(editPlayer(db, added.player.id, { status: 'withdrawn' })).rejects.toMatchObject({ status: 409, code: 'INVALID_STATE', field: 'status' });
    } finally {
      await cleanup();
    }
  });

  it('REG-007 AC3: the import audit entry also says whether parents were confirmed and how many under-16 rows were saved', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      await executeBulkImport(db, 'Mário Tóth,12,M\nPeter Malý,30,M', 'admin@tournaments.sk', { parentConfirmed: true });
      const audits = (await db.select().from(auditEntries)).filter((e) => e.what === 'player.import');
      expect(audits).toHaveLength(1);
      expect(audits[0].after).toMatchObject({ importedCount: 2, parentConfirmed: true, underSixteenImported: 1 });
    } finally {
      await cleanup();
    }
  });

  it('REG-007 AC2: saving 500 rows is one transaction and fast (time reported)', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const content = Array.from({ length: 500 }, (_v, i) => `Hráč Číslo${i},${18 + (i % 60)},${i % 2 ? 'F' : 'M'}`).join('\n');
      const t0 = performance.now();
      const result = await executeBulkImport(db, content, 'admin@tournaments.sk', { requestId: 'req-big-import' });
      const ms = Math.round(performance.now() - t0);
      process.stderr.write(`IMPORT500 ms=${ms}\n`);
      expect(result).toMatchObject({ importedCount: 500, errors: [] });
      expect(await db.select().from(players)).toHaveLength(500);
      expect(ms).toBeLessThan(10_000);
    } finally {
      await cleanup();
    }
  });
});
