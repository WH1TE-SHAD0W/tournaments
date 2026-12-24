import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase } from './test-db.js';
import { tournaments, verification } from '../db/schema.js';

/**
 * PLT-006 item 4, PRV-003 item 3: the real server (`index.ts`) meets an unexpected error in a request and then one that
 * nobody catches. Both must be in its output, and in no table and no file.
 */

/** In the error's class name (which a log line shows) and in its message (which it does not). */
const MARKER = 'Marker1581Error';
/** The counter of Sentry reports (item 7), the only file the server may write. */
const COUNTER_FILE = 'tournaments-sentry-reports.json';
const WRITE_LINE = 'test-saw-a-file-write ';

/**
 * Loaded into the server before its own code. The registration's transaction fails with the marked error (a plain query
 * would wrap it in Drizzle's own class); every other one works, so an error stored through one is found. SIGUSR2 throws
 * the error where nobody catches it. Each write through `node:fs` in the main thread is printed.
 */
const PRELOAD = `
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { resolve } from 'node:path';
const require = createRequire(${JSON.stringify(import.meta.url)});
class ${MARKER} extends Error {}
const { Pool } = require('pg');
const connect = Pool.prototype.connect;
Pool.prototype.connect = function (callback) {
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = 50;
  // Without this script's own frames: their file name is its whole text, the name searched for below included.
  const callers = new Error().stack.split('\\n').filter((line) => !line.includes('data:text')).join();
  Error.stackTraceLimit = limit;
  // With a callback it is the pool's own call for a plain query.
  if (callback || !/modules.registration.routes/.test(callers)) return connect.call(this, callback);
  return Promise.reject(new ${MARKER}('${MARKER} in a request'));
};
process.on('SIGUSR2', async () => {
  // A transaction outside the registration must work, or an error stored through one would not be found.
  const client = await new Pool({ connectionString: process.env.DATABASE_URL }).connect();
  client.release();
  process.stdout.write('test-other-transactions-work\\n');
  setImmediate(() => { throw new ${MARKER}('${MARKER} nobody caught'); });
});

const fs = require('node:fs');
const say = (file) => process.stderr.write(${JSON.stringify(WRITE_LINE)} + (typeof file === 'number' ? 'fd' : resolve(String(file?.pathname ?? file))) + '\\n');
const reads = (flags) => flags === undefined || flags === null || flags === 'r' || flags === 'rs' || (typeof flags === 'number' && (flags & 3) === 0);
const patch = (target, name, before) => {
  const original = target[name];
  target[name] = function (...args) { before(...args); return original.apply(this, args); };
};
for (const target of [fs, fs.promises]) {
  for (const base of ['writeFile', 'appendFile', 'mkdir', 'mkdtemp']) {
    for (const name of [base, base + 'Sync']) if (target[name]) patch(target, name, (file) => say(file));
  }
  for (const base of ['copyFile', 'cp', 'rename', 'link', 'symlink']) {
    for (const name of [base, base + 'Sync']) if (target[name]) patch(target, name, (_from, to) => say(to));
  }
  for (const name of ['open', 'openSync']) if (target[name]) patch(target, name, (file, flags) => { if (typeof flags !== 'function' && !reads(flags)) say(file); });
}
patch(fs, 'createWriteStream', (file) => say(file));
syncBuiltinESMExports();
`;

describe('PLT-006 item 4: the app keeps no log of its own', () => {
  type TestDb = Awaited<ReturnType<typeof createTestDatabase>>;
  let database: TestDb;
  let sentry: Server;
  let reports = 0;
  /** The server's own temporary folder, empty at the start. */
  let temp: string;

  let child: ChildProcess | undefined;
  let out = '';
  let answer: { status: number; body: unknown };
  let exitCode: number | null;

  async function freePort(): Promise<number> {
    const probe = createServer();
    await new Promise<void>((done) => probe.listen(0, done));
    const { port } = probe.address() as AddressInfo;
    await new Promise((done) => probe.close(done));
    return port;
  }

  beforeAll(async () => {
    database = await createTestDatabase();
    await database.db.insert(tournaments).values({
      id: 'marker1581',
      name: 'Skúšobný turnaj',
      date: '2026-12-29',
      venue: 'Hala',
      status: 'Draft',
      registrationKeyHash: 'open',
      refereePinHash: 'none',
    });
    temp = mkdtempSync(join(tmpdir(), 'errors-not-stored-'));
    // Reporting is on, so that a counter of reports is written if the server keeps one (item 7).
    sentry = createServer((req, res) => {
      reports += 1;
      req.resume();
      req.on('end', () => res.end('{}'));
    });
    await new Promise<void>((done) => sentry.listen(0, '127.0.0.1', done));

    const port = await freePort();
    const isBuiltJs = import.meta.url.endsWith('.js');
    const index = fileURLToPath(new URL(`../index${isBuiltJs ? '.js' : '.ts'}`, import.meta.url));
    const server = spawn(
      process.execPath,
      [...(isBuiltJs ? [] : ['--import', 'tsx']), '--import', `data:text/javascript,${encodeURIComponent(PRELOAD)}`, index],
      {
        env: {
          ...process.env,
          NODE_ENV: 'test',
          PORT: String(port),
          DATABASE_URL: database.connectionString,
          SENTRY_DSN: `http://testkey@127.0.0.1:${(sentry.address() as AddressInfo).port}/42`,
          TURNSTILE_SECRET_KEY: '',
          TMPDIR: temp,
          TSX_DISABLE_CACHE: '1', // tsx, not the server, keeps compiled files in the temporary folder
        },
      },
    );
    child = server;
    const closed = new Promise<number | null>((done) => server.on('close', done));
    const listening = new Promise<void>((done) => {
      const read = (chunk: Buffer) => {
        out += chunk.toString();
        if (out.includes('server listening')) done();
      };
      server.stdout.on('data', read);
      server.stderr.on('data', read);
    });
    await Promise.race([
      listening,
      closed.then(() => {
        throw new Error(`the server ended before it listened:\n${out}`);
      }),
    ]);
    const res = await fetch(`http://127.0.0.1:${port}/api/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-request-id': crypto.randomUUID() },
      body: JSON.stringify({ name: 'Mária Kováčová', age: 30, sex: 'F', cfTurnstileToken: 'valid-token' }),
      signal: AbortSignal.timeout(20_000),
    });
    answer = { status: res.status, body: await res.json() };
    // Time for a write that comes a little after the answer.
    await new Promise((done) => setTimeout(done, 1500));
    server.kill('SIGUSR2');
    exitCode = await closed;
  }, 60_000);

  afterAll(async () => {
    child?.kill('SIGKILL'); // still running only when the start or the request hung
    if (sentry) await new Promise((done) => sentry.close(done));
    if (temp) rmSync(temp, { recursive: true });
    await database?.cleanup();
  });

  /** Every table of the database that has a row with the marker anywhere in it. */
  async function tablesWithMarker(): Promise<string[]> {
    const { rows } = await database.pool.query<{ name: string }>(
      `SELECT format('%I.%I', table_schema, table_name) AS name FROM information_schema.tables
       WHERE table_type = 'BASE TABLE' AND table_schema NOT IN ('pg_catalog', 'information_schema')`,
    );
    expect(rows.length).toBeGreaterThan(20);
    const found: string[] = [];
    for (const { name } of rows) {
      const hit = await database.pool.query(`SELECT 1 FROM ${name} AS t WHERE t::text ILIKE $1 LIMIT 1`, [`%${MARKER}%`]);
      if (hit.rowCount) found.push(name);
    }
    return found;
  }

  it('PLT-006 item 4: an unexpected error in a request and one nobody caught are both in the output', () => {
    // The answer says nothing about the error, so an encrypted stored reply cannot hold it either.
    expect(answer).toEqual({ status: 500, body: { code: 'INTERNAL_ERROR' } });
    expect(exitCode).toBe(1);
    const lines = out.split('\n').filter((line) => line.includes(MARKER));
    expect(lines.map((line) => JSON.parse(line) as object)).toEqual([
      expect.objectContaining({ msg: 'unexpected error', error: MARKER, path: '/api/register' }),
      expect.objectContaining({ msg: 'server crashed', error: MARKER }),
    ]);
    expect(reports).toBeGreaterThan(0);
    expect(out).toContain('test-other-transactions-work');
  });

  it('PLT-006 item 4, PRV-003 item 3: the error is in no row of any table', async () => {
    expect(await tablesWithMarker()).toEqual([]);
    // The search does find a marker that is there.
    await database.db.insert(verification).values({ id: 'x', identifier: `a ${MARKER} b`, value: 'x', expiresAt: new Date() });
    expect(await tablesWithMarker()).toEqual(['public.verification']);
  });

  it('PLT-006 item 4: the server wrote no file, except the report counter of item 7', () => {
    const written = out
      .split('\n')
      .filter((line) => line.startsWith(WRITE_LINE))
      .map((line) => line.slice(WRITE_LINE.length));
    // Item 7: one small file in the temporary folder, written beside itself first and then renamed (#1578).
    const allowed = [join(temp, COUNTER_FILE), join(temp, `${COUNTER_FILE}.tmp`)];
    expect(written.filter((file) => !allowed.includes(file))).toEqual([]);
    const left = readdirSync(temp);
    expect(left.filter((name) => name !== COUNTER_FILE)).toEqual([]);
    for (const name of left) expect(readFileSync(join(temp, name), 'utf8')).not.toContain(MARKER);
  });

  it('PLT-006 item 4: the check of the files sees a write through node:fs, also a copy and a rename', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'errors-not-stored-probe-'));
    const file = join(folder, 'probe');
    const script = join(folder, 'probe.mjs');
    writeFileSync(
      script,
      `import { appendFileSync, copyFileSync, createWriteStream, openSync, readFileSync, renameSync, writeFile } from 'node:fs';
       import * as promises from 'node:fs/promises';
       readFileSync(${JSON.stringify(script)});
       openSync(${JSON.stringify(script)}, 'r');
       appendFileSync(${JSON.stringify(file)} + 1, 'x');
       writeFile(${JSON.stringify(file)} + 2, 'x', () => {});
       createWriteStream(${JSON.stringify(file)} + 3).end('x');
       openSync(${JSON.stringify(file)} + 4, 'a');
       await promises.writeFile(${JSON.stringify(file)} + 5, 'x');
       await (await promises.open(${JSON.stringify(file)} + 6, 'w')).close();
       copyFileSync(${JSON.stringify(script)}, ${JSON.stringify(file)} + 7);
       renameSync(${JSON.stringify(file)} + 7, ${JSON.stringify(file)} + 8);`,
    );
    const probe = spawn(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(PRELOAD)}`, script]);
    let seen = '';
    probe.stderr.on('data', (chunk: Buffer) => (seen += chunk.toString()));
    await new Promise((done) => probe.on('close', done));
    rmSync(folder, { recursive: true });
    const files = new Set(seen.split('\n').filter((line) => line.startsWith(WRITE_LINE)));
    expect([...files].sort()).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map((n) => `${WRITE_LINE}${file}${n}`));
  });
});
