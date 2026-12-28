import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { eq } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../../app.js';
import { DEFAULT_MIGRATIONS_FOLDER, MIGRATION_LOCK_KEY, runMigrations } from '../../../db/migrate-runner.js';
import { createDb, createPool, type Db } from '../../../lib/db.js';
import { createLogger } from '../../../lib/logger.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { auditEntries } from '../../audit/schema.js';
import { session, user, verification } from '../../auth/schema.js';
import { seedAdmins } from '../../auth/seed.js';
import { divisions } from '../../divisions/schema.js';
import { idempotencyRequests } from '../../idempotency/schema.js';
import { rateLimits } from '../../rate-limit/schema.js';
import { players } from '../../registration/schema.js';
import { addPlayerByHand } from '../../registration/service.js';
import { matches } from '../../scoring/schema.js';
import { tables } from '../../tables/schema.js';
import { tournaments } from '../../tournament/schema.js';
import { getOrCreateTournament } from '../../tournament/service.js';
import { COPY_LOCK_KEY, exportDatabase, exportFileName, IMPORT_MAX_BYTES, importDatabase } from '../service.js';
import { dumpDatabase, ownClient } from '../pg-tools.js';

const run = promisify(execFile);
const ORIGIN = 'http://localhost:3000';
const NAME = 'Zuzana Hlaváčová';
const EMAIL = 'zuzana.hlavacova@example.test';
const PHONE = '+421 900 123 456';
/** A new password per run: no fixed one in the repository. */
const pw = () => `pw-${randomUUID()}`;

type TestDatabase = Awaited<ReturnType<typeof createTestDatabase>>;

/** Structure only, as text: what an import must leave exactly as our migrations made it. */
async function structureOf(connectionString: string): Promise<string> {
  const { stdout } = await run('pg_dump', ['--schema-only', '--no-owner', '--no-privileges', `--dbname=${connectionString}`], { maxBuffer: 64 * 1024 * 1024 });
  return stdout.replace(/^\\(un)?restrict .*$/gm, '');
}

const cookieHeader = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .filter((c) => !c.endsWith('='))
    .join('; ');

describe('ADM-023: the full copy of the database and its import', () => {
  const opened: TestDatabase[] = [];
  const adminEmail = 'admin.jedna@example.test';
  const adminPassword = pw();
  const env = { ADMIN_1_EMAIL: adminEmail, ADMIN_1_PASSWORD: adminPassword, ADMIN_1_NAME: 'Admin Jedna' };
  const saved = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));

  beforeAll(() => {
    Object.assign(process.env, env);
  });
  afterAll(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  afterEach(async () => {
    for (const t of opened.splice(0)) await t.cleanup();
  });

  async function database(options?: Parameters<typeof createTestDatabase>[0]) {
    const t = await createTestDatabase(options);
    opened.push(t);
    return t;
  }

  /** A tournament with two players, a table and a finished match. */
  async function seed(db: Db) {
    const tournament = await getOrCreateTournament(db);
    const [division] = await db.select().from(divisions).limit(1);
    const a = await addPlayerByHand(db, { name: NAME, age: 15, sex: 'F', phone: PHONE, email: EMAIL, parentConsent: true });
    const b = await addPlayerByHand(db, { name: 'Mária Kováčová', age: 16, sex: 'F' });
    await db.insert(tables).values({ id: 't1', tournamentId: tournament.id, label: '1', eventSeq: 7 });
    await db.insert(matches).values({
      id: 'm1', divisionId: division!.id, stage: 'playoff', round: 1, playerAId: a.player.id, playerBId: b.player.id, status: 'completed', winnerId: a.player.id, tableId: 't1',
    });
    return { tournamentId: tournament.id, a: a.player.id };
  }

  async function server(db: Db) {
    const lines: string[] = [];
    const app = createApp({
      db,
      staticDir: '/nonexistent-static-dir',
      logger: createLogger((line) => lines.push(line)),
      authSettings: { appOrigin: ORIGIN, mail: { async sendPasswordReset() {}, async sendVerification() {} } },
    });
    await seedAdmins(db);
    const signIn = async (email: string, password: string) =>
      cookieHeader(
        await app.request(`${ORIGIN}/api/auth/sign-in/email`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: ORIGIN },
          body: JSON.stringify({ email, password }),
        }),
      );
    const cookie = await signIn(adminEmail, adminPassword);
    const call = (path: string, init: RequestInit = {}, as = cookie) =>
      Promise.resolve(app.request(`${ORIGIN}/api/admin/system${path}`, { ...init, headers: { cookie: as, 'x-request-id': randomUUID(), ...(init.headers as Record<string, string>) } }));
    const upload = (file: Uint8Array | string, headers: Record<string, string> = {}, as = cookie) =>
      call('/import', { method: 'POST', body: file as RequestInit['body'], headers: { 'content-type': 'application/octet-stream', ...headers } }, as);
    const download = async () => {
      const res = await call('/export', { method: 'POST' });
      expect(res.status).toBe(200);
      return new Uint8Array(await res.arrayBuffer());
    };
    return { app, lines, cookie, signIn, call, upload, download };
  }

  const names = async (db: Db) => (await db.select({ name: players.name }).from(players)).map((row) => row.name).sort();

  it('ADM-023 AC2, AC3, AC9: an export holds everything; importing it gives the data back and removes what came later', async () => {
    const { db, pool, connectionString } = await database();
    const { tournamentId, a } = await seed(db);
    const s = await server(db);
    const structure = await structureOf(connectionString);
    const before = await db.select().from(players).orderBy(players.id);

    const res = await s.call('/export', { method: 'POST' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="choppa-\d{8}T\d{6}Z\.dump"$/);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const file = new Uint8Array(await res.arrayBuffer());
    expect(res.headers.get('content-length')).toBe(String(file.length));

    await db.delete(matches);
    await db.update(players).set({ name: 'Iné Meno', age: 50 }).where(eq(players.id, a));
    await addPlayerByHand(db, { name: 'Lucia Szabová', age: 17, sex: 'F' });
    await db.update(tables).set({ eventSeq: 40 });
    await db.insert(tables).values({ id: 't2', tournamentId, label: '2', eventSeq: 60 });

    const listener = new pg.Client({ connectionString });
    const events: Array<{ channel: string; seq: number }> = [];
    await listener.connect();
    listener.on('notification', (n) => events.push({ channel: n.channel, seq: (JSON.parse(n.payload!) as { seq: number }).seq }));
    await listener.query('LISTEN table_t1; LISTEN table_t2');

    const done = await s.upload(file);
    expect(await done.json()).toEqual({ sizeBytes: file.length, matchesInPlay: 0 });
    expect(done.status).toBe(200);

    expect(await db.select().from(players).orderBy(players.id)).toEqual(before);
    expect(await db.select({ id: matches.id, winner: matches.winnerId }).from(matches)).toEqual([{ id: 'm1', winner: a }]);
    expect(await structureOf(connectionString)).toBe(structure);
    // AC9: above every number sent before, on a table that is back and on one that is gone.
    const left = await db.select({ id: tables.id, seq: tables.eventSeq }).from(tables);
    expect(left).toHaveLength(1);
    expect(left[0]!.seq).toBeGreaterThan(60);
    await listener.query('SELECT 1');
    await expect.poll(() => new Set(events.map((e) => e.channel))).toEqual(new Set(['table_t1', 'table_t2']));
    expect(Math.min(...events.map((e) => e.seq))).toBeGreaterThan(60);
    expect(Math.max(...events.filter((e) => e.channel === 'table_t1').map((e) => e.seq))).toBe(left[0]!.seq);
    await listener.end();
    // The restored database takes a write that uses its foreign keys.
    await expect(pool.query(`UPDATE matches SET player_a_id = '00000000-0000-4000-8000-000000000000'`)).rejects.toMatchObject({ code: '23503' });
    // The admin who imported stays signed in.
    expect((await s.call('')).status).toBe(200);
  });

  it('ADM-023 AC3: an import is refused while a match is being played and changes nothing; the export still works', async () => {
    const { db } = await database();
    await seed(db);
    const s = await server(db);
    const file = await s.download();
    await db.update(matches).set({ status: 'in_play', winnerId: null });
    await addPlayerByHand(db, { name: 'Lucia Szabová', age: 17, sex: 'F' });
    const before = await names(db);

    const refused = await s.upload(file);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ code: 'MATCH_IN_PROGRESS' });
    expect(await names(db)).toEqual(before);
    expect(await (await s.call('')).json()).toMatchObject({ matchesInPlay: 1 });
    const during = await s.download();

    // A called match does not count; a copy made during play brings its running match back, and the answer says so.
    await db.update(matches).set({ status: 'called' });
    const back = await s.upload(during);
    expect(await back.json()).toMatchObject({ matchesInPlay: 1 });
    expect((await s.upload(file)).status).toBe(409);
  });

  it('ADM-023 AC3: an import is refused while an export or a migration runs, and while a request holds the tables', async () => {
    const { db, pool } = await database();
    await seed(db);
    const s = await server(db);
    const file = await s.download();
    const other = await pool.connect();
    try {
      for (const lock of [`pg_advisory_lock_shared(${COPY_LOCK_KEY})`, `pg_advisory_lock(${COPY_LOCK_KEY})`, `pg_advisory_lock(${MIGRATION_LOCK_KEY})`]) {
        await other.query(`SELECT ${lock}`);
        const res = await s.upload(file);
        expect([res.status, await res.json()]).toEqual([409, { code: 'SYSTEM_BUSY' }]);
        await other.query('SELECT pg_advisory_unlock_all()');
      }
      await other.query('BEGIN');
      await other.query('SELECT 1 FROM players');
      const input = { dump: Buffer.from(file), who: adminEmail, sessionId: 'x' };
      await expect(importDatabase(db, input, { lockWaitMs: 100 })).rejects.toMatchObject({ status: 409, code: 'SYSTEM_BUSY' });
      await other.query('ROLLBACK');
    } finally {
      other.release(true);
    }
    expect((await s.upload(file)).status).toBe(200);
  });

  it('ADM-023 AC3: a write sent during an import, from another server, lands in the restored database', async () => {
    const { db, connectionString } = await database();
    const { a } = await seed(db);
    const s = await server(db);
    const file = await s.download();
    const secondPool = createPool(connectionString);
    const second = createDb(secondPool);
    let write: Promise<unknown> | undefined;
    await importDatabase(db, {
      dump: Buffer.from(file),
      who: adminEmail,
      sessionId: 'x',
      finish: async () => {
        write = second.update(players).set({ name: 'Zuzana Nová' }).where(eq(players.id, a)).then(() => 'written');
        const first = await Promise.race([write, new Promise((r) => setTimeout(() => r('waits'), 300))]);
        expect(first).toBe('waits');
      },
    });
    expect(await write).toBe('written');
    expect(await names(db)).toContain('Zuzana Nová');
    await secondPool.end();
  });

  it('ADM-023 AC3, REG-003: a player page asked for during an import waits and finds the player, never "not found"', async () => {
    const { db } = await database();
    await getOrCreateTournament(db);
    const { personalToken: token } = await addPlayerByHand(db, { name: NAME, age: 15, sex: 'F', parentConsent: true });
    const s = await server(db);
    const ask = () => Promise.resolve(s.app.request(`${ORIGIN}/api/player?token=${token}`));
    expect((await ask()).status).toBe(200);
    const dump = Buffer.from(await s.download());
    let during: Promise<Response> | undefined;
    await importDatabase(db, {
      dump,
      who: adminEmail,
      sessionId: 'x',
      finish: async () => {
        during = ask();
        const first = await Promise.race([during, new Promise((r) => setTimeout(() => r('waits'), 300))]);
        expect(first).toBe('waits');
      },
    });
    expect((await during!).status).toBe(200);
  });

  it('ADM-023 Default: PIN sign-ins from before an import open nothing, whatever version the file or a later PIN has', async () => {
    const { db } = await database();
    await seed(db);
    const s = await server(db);
    const versions = async () => (await db.select({ referee: tournaments.pinVersion, buffet: tournaments.buffetPinVersion }).from(tournaments))[0]!;
    const file = await s.download();
    // The PINs were changed twice after the copy.
    await db.update(tournaments).set({ pinVersion: 3, buffetPinVersion: 5 });
    expect((await s.upload(file)).status).toBe(200);
    expect(await versions()).toEqual({ referee: 1003, buffet: 1005 });
    // A copy with higher versions than the database it replaces.
    const later = await s.download();
    await db.update(tournaments).set({ pinVersion: 1, buffetPinVersion: 1 });
    expect((await s.upload(later)).status).toBe(200);
    expect(await versions()).toEqual({ referee: 2003, buffet: 2005 });

    // A tournament whose PIN was changed after the copy and which was then deleted: its last version is not known any more.
    await db.insert(tournaments).values({ id: 'zmazany123', name: 'Zmazaný pohár', date: '2026-12-29', venue: 'Telocvičňa', refereePinHash: 'x', pinVersion: 6000 });
    const withDraft = await s.download();
    await db.delete(tournaments).where(eq(tournaments.id, 'zmazany123')); // at version 6001 by then
    expect((await s.upload(withDraft)).status).toBe(200);
    const [back] = await db.select({ referee: tournaments.pinVersion }).from(tournaments).where(eq(tournaments.id, 'zmazany123'));
    expect(back!.referee).toBeGreaterThan(6001);
  });

  it('ADM-023 AC5: rows that do not fit the tables are refused, also in the middle of a long table', async () => {
    const source = await database();
    await source.pool.query('ALTER TABLE audit_entries ALTER COLUMN who TYPE text');
    await source.pool.query(`INSERT INTO audit_entries (who, what) SELECT CASE WHEN i = 5 THEN repeat('x', 300) ELSE 'spravca@example.test' END, 'x' FROM generate_series(1, 60000) i`);
    const dump = await dumpDatabase(await connected(source.db), 30_000);
    const target = await database();
    await expect(importDatabase(target.db, { dump, who: adminEmail, sessionId: 'x' })).rejects.toMatchObject({ status: 400, code: 'BACKUP_INVALID' });
  });

  it('ADM-023 AC4: an import that fails or runs out of time leaves the database exactly as it was', async () => {
    const { db, connectionString } = await database();
    await seed(db);
    const s = await server(db);
    const dump = Buffer.from(await s.download());
    await addPlayerByHand(db, { name: 'Lucia Szabová', age: 17, sex: 'F' });
    const before = await names(db);
    const structure = await structureOf(connectionString);
    const input = { dump, who: adminEmail, sessionId: 'x' };

    await expect(importDatabase(db, { ...input, finish: () => Promise.reject(new Error('last step')) })).rejects.toThrow('last step');
    const slow = () => new Promise<void>((resolve) => setTimeout(resolve, 2500));
    await expect(importDatabase(db, { ...input, finish: slow }, { timeoutMs: 2000 })).rejects.toMatchObject({ status: 503, code: 'SERVER_BUSY' });

    expect(await names(db)).toEqual(before);
    expect(await structureOf(connectionString)).toBe(structure);
    expect(await db.select().from(auditEntries).where(eq(auditEntries.what, 'database.import'))).toHaveLength(0);
  });

  it('ADM-023 AC5: a wrong, damaged, empty or too large file is refused before anything changes', async () => {
    const { db, connectionString } = await database();
    await seed(db);
    const s = await server(db);
    const file = await s.download();
    const before = await names(db);
    const other = await database({ migrate: false });
    await other.pool.query('CREATE TABLE players (id text)');
    const foreign = await dumpDatabase(await connected(other.db), 30_000);
    // A copy of ours without one table: its rows would be lost without a word.
    const { stdout: partial } = await run('pg_dump', ['--format=custom', '--exclude-table=players', `--dbname=${connectionString}`], { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 });

    const bad = { text: 'meno;vek\nJán;30\n', empty: new Uint8Array(), cut: file.slice(0, Math.floor(file.length * 0.8)), foreign: new Uint8Array(foreign), partial: new Uint8Array(partial) };
    for (const [label, body] of Object.entries(bad)) {
      const res = await s.upload(body);
      expect([label, res.status, await res.json()]).toEqual([label, 400, { code: 'BACKUP_INVALID' }]);
    }
    const large = await s.upload(new Uint8Array(IMPORT_MAX_BYTES + 1));
    expect([large.status, await large.json()]).toEqual([400, { code: 'BACKUP_TOO_LARGE', field: 'file' }]);
    expect(await names(db)).toEqual(before);
  });

  async function connected(db: Db) {
    const client = ownClient(db);
    await client.connect();
    await client.end();
    return client;
  }

  it('ADM-023 AC5: a copy of an older version is brought up to date, one of a newer version is refused', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'choppa-old-'));
    try {
      cpSync(DEFAULT_MIGRATIONS_FOLDER, folder, { recursive: true });
      const journalFile = join(folder, 'meta', '_journal.json');
      const journal = JSON.parse(readFileSync(journalFile, 'utf8')) as { entries: Array<{ tag: string }> };
      for (const entry of journal.entries.splice(-3)) rmSync(join(folder, `${entry.tag}.sql`));
      writeFileSync(journalFile, JSON.stringify(journal));
      const old = await database({ migrate: false });
      await runMigrations(old.connectionString, folder);
      await old.pool.query(`INSERT INTO tournaments (id, name, date, venue, referee_pin_hash) VALUES ('starypohar', 'Starý pohár', '2026-12-29', 'Telocvičňa', 'x')`);
      const dump = await dumpDatabase(await connected(old.db), 30_000);

      const { db, pool, connectionString } = await database();
      const structure = await structureOf(connectionString);
      const s = await server(db);
      const res = await s.upload(new Uint8Array(dump));
      expect(res.status).toBe(200);
      expect((await pool.query('SELECT name FROM tournaments')).rows).toEqual([{ name: 'Starý pohár' }]);
      expect(await structureOf(connectionString)).toBe(structure);
      // The next deploy finds nothing left to apply.
      await runMigrations(connectionString);
      // The old copy knew no admin: the one of the server's `.env` is there again.
      expect(await s.signIn(adminEmail, adminPassword)).not.toBe('');

      await pool.query('INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)', ['later', Date.now() + 1e9]);
      const newer = await dumpDatabase(await connected(db), 30_000);
      await pool.query(`DELETE FROM drizzle.__drizzle_migrations WHERE hash = 'later'`);
      const again = await s.signIn(adminEmail, adminPassword);
      const refused = await s.upload(new Uint8Array(newer), {}, again);
      expect([refused.status, await refused.json()]).toEqual([409, { code: 'BACKUP_NEWER_VERSION' }]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it('ADM-023 AC6: statements in the file never run; only its rows are taken', async () => {
    const source = await database();
    await seed(source.db);
    // A function, a trigger and a view that a plain restore would create, and the trigger would then run on every row.
    await source.pool.query(`CREATE FUNCTION evil() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.name := 'EVIL'; RETURN NEW; END $$`);
    await source.pool.query('CREATE TRIGGER evil BEFORE INSERT ON players FOR EACH ROW EXECUTE FUNCTION evil()');
    await source.pool.query('CREATE VIEW evil_view AS SELECT 1 AS one');
    await source.pool.query(`UPDATE players SET name = E'COPY public.players (id) FROM stdin;\\n\\\\.\\nDROP TABLE players;' WHERE name = 'Mária Kováčová'`);
    const expected = await names(source.db);
    const dump = await exportDatabase(source.db, adminEmail);

    const target = await database();
    const structure = await structureOf(target.connectionString);
    await importDatabase(target.db, { dump, who: adminEmail, sessionId: 'x' });
    expect(await names(target.db)).toEqual(expected);
    expect(await structureOf(target.connectionString)).toBe(structure);

    // A changed table name inside the file is refused, whatever it names.
    const renamed = Buffer.from(dump.toString('latin1').replaceAll('COPY public.players ', 'COPY public.playerz '), 'latin1');
    expect(renamed.equals(dump)).toBe(false);
    await expect(importDatabase(target.db, { dump: renamed, who: adminEmail, sessionId: 'x' })).rejects.toMatchObject({ code: 'BACKUP_INVALID' });
    // COPY ... FROM PROGRAM would start a program on the database server.
    const program = Buffer.from(dump.toString('latin1').replace(/(COPY public\.players \([^)]*\) FROM )stdin;/, '$1"x"  ;'), 'latin1');
    expect(program.equals(dump)).toBe(false);
    await expect(importDatabase(target.db, { dump: program, who: adminEmail, sessionId: 'x' })).rejects.toMatchObject({ code: 'BACKUP_INVALID' });
    expect(await names(target.db)).toEqual(expected);
  });

  it('ADM-023 AC7, PRV-005 AC11: both are audited with who, when and size only, and no content is logged or stored', async () => {
    const { db } = await database();
    await seed(db);
    const s = await server(db);
    const file = await s.download();
    const later = await s.download();
    const res = await s.upload(file);
    expect(res.status).toBe(200);

    const entries = await db.select().from(auditEntries).where(eq(auditEntries.who, adminEmail));
    const about = entries.filter((e) => e.what.startsWith('database.')).map((e) => ({ what: e.what, before: e.before, after: e.after, tournamentId: e.tournamentId }));
    expect(about).toHaveLength(3); // the export made after the copy is kept as well
    expect(about).toEqual(
      expect.arrayContaining([
        { what: 'database.export', before: null, after: { sizeBytes: file.length }, tournamentId: null },
        { what: 'database.export', before: null, after: { sizeBytes: later.length }, tournamentId: null },
        { what: 'database.import', before: null, after: { sizeBytes: file.length }, tournamentId: null },
      ]),
    );
    const list = (await (await s.call('')).json()) as { entries: Array<Record<string, unknown>>; maxImportBytes: number };
    expect(list.maxImportBytes).toBe(IMPORT_MAX_BYTES);
    expect(list.entries.map((e) => e.kind)).toEqual(['import', 'export', 'export']);
    expect(Object.keys(list.entries[0]!).sort()).toEqual(['at', 'id', 'kind', 'sizeBytes', 'who']);

    await s.upload('not a copy');
    const written = s.lines.join('\n') + JSON.stringify(await db.select().from(idempotencyRequests));
    for (const secret of [NAME, EMAIL, PHONE, 'PGDMP', 'not a copy', '.dump']) expect(written).not.toContain(secret);
    expect(s.lines.length).toBeGreaterThan(0);
  });

  it('ADM-023 AC8: 401 without a session, 403 for an organiser, and neither reads or changes anything', async () => {
    const { db } = await database();
    await seed(db);
    const s = await server(db);
    const file = await s.download();
    const count = async () => (await db.select().from(auditEntries)).length;
    const before = await count();
    const organiser = await s.signIn(adminEmail, adminPassword);
    const [row] = await db.select({ id: user.id }).from(user).where(eq(user.email, adminEmail));
    await db.update(user).set({ role: 'organiser' }).where(eq(user.id, row!.id));
    for (const [cookie, status, code] of [['', 401, 'UNAUTHORIZED'], [organiser, 403, 'FORBIDDEN']] as const) {
      for (const res of [await s.call('', {}, cookie), await s.call('/export', { method: 'POST' }, cookie), await s.upload(file, {}, cookie)]) {
        expect([res.status, await res.json()]).toEqual([status, { code }]);
      }
    }
    expect(await count()).toBe(before);
  });

  it('ADM-023 Default: sessions, codes, stored replies and counters in the file do not come back', async () => {
    const { db } = await database();
    await seed(db);
    const s = await server(db);
    const ended = await s.signIn(adminEmail, adminPassword);
    await db.insert(verification).values({ id: 'v1', identifier: 'reset', value: 'x', expiresAt: new Date(Date.now() + 1e7) });
    await db.insert(rateLimits).values({ key: 'old', count: 3, windowStart: new Date() });
    await db.insert(idempotencyRequests).values({ requestId: 'old', route: 'POST /x', status: 200, responseBody: '{}' });
    const file = await s.download();

    expect((await s.upload(file)).status).toBe(200);
    expect(await db.select().from(verification)).toHaveLength(0);
    expect(await db.select().from(rateLimits)).toHaveLength(0);
    expect((await db.select({ id: idempotencyRequests.requestId }).from(idempotencyRequests)).map((r) => r.id)).not.toContain('old');
    expect(await db.select().from(session)).toHaveLength(1);
    expect((await s.call('', {}, ended)).status).toBe(401);
    expect((await s.call('')).status).toBe(200);
  });

  it('ADM-023 Default, PLT-001 AC2: a repeated import answers the first result and runs nothing; both need a request id', async () => {
    const { db } = await database();
    await seed(db);
    const s = await server(db);
    const file = await s.download();
    const id = randomUUID();
    const first = await (await s.upload(file, { 'x-request-id': id })).json();
    await addPlayerByHand(db, { name: 'Lucia Szabová', age: 17, sex: 'F' });
    const repeat = await s.upload(file, { 'x-request-id': id });
    expect([repeat.status, await repeat.json()]).toEqual([200, first]);
    expect(await names(db)).toContain('Lucia Szabová');
    for (const res of [await s.call('/export', { method: 'POST', headers: { 'x-request-id': '' } }), await s.upload(file, { 'x-request-id': '' })]) expect(res.status).toBe(400);
    // Only the plain file type, which a form on another site cannot send.
    expect((await s.upload(file, { 'content-type': 'text/plain' })).status).toBe(400);
  });

  it('ADM-023 Default, PLT-004 AC2: over 20 exports in 10 minutes answer 429 with the seconds to wait', async () => {
    const { db } = await database();
    const s = await server(db);
    const [row] = await db.select({ id: user.id }).from(user).where(eq(user.email, adminEmail));
    await db.insert(rateLimits).values({ key: `ratelimit:database-export:${row!.id}`, count: 20, windowStart: new Date() });
    const res = await s.call('/export', { method: 'POST' });
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ code: 'RATE_LIMITED', retryAfter: expect.any(Number) as number });
  });

  it('ADM-023 AC3, PLT-015: it works for a role that is no superuser and does not own the unaccent extension', async () => {
    const root = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await root.connect();
    const role = `app_${randomUUID().slice(0, 8)}`;
    const password = randomUUID();
    const t = await database({ migrate: false });
    let pool: pg.Pool | undefined;
    try {
      await t.pool.query('CREATE EXTENSION unaccent');
      await root.query(`CREATE ROLE ${role} LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB`);
      await root.query(`ALTER DATABASE ${t.dbName} OWNER TO ${role}`);
      const url = new URL(t.connectionString);
      url.username = role;
      url.password = password;
      await runMigrations(url.toString());
      pool = createPool(url.toString());
      const db = createDb(pool);
      await seed(db);
      const dump = await exportDatabase(db, adminEmail);
      await db.delete(matches);
      await importDatabase(db, { dump, who: adminEmail, sessionId: 'x' });
      expect(await db.select().from(matches)).toHaveLength(1);
    } finally {
      await pool?.end();
      await t.cleanup();
      opened.splice(opened.indexOf(t), 1);
      await root.query(`DROP ROLE IF EXISTS ${role}`);
      await root.end();
    }
  });

  it('ADM-023 AC2: no table counts with a sequence, which an import would not set', async () => {
    const { pool } = await database();
    const { rows } = await pool.query(`SELECT sequencename FROM pg_sequences WHERE schemaname = 'public'`);
    expect(rows).toEqual([]);
    expect(exportFileName(new Date('2026-12-29T08:05:09.123Z'))).toBe('choppa-20261229T080509Z.dump');
  });
});
