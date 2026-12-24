import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { CRASH_FLUSH_MS, installCrashHandlers, type CrashHandlerOptions } from './crash.js';
import { errorClass, errorCode, safeError, stackPositions } from './error-info.js';
import { createLogger } from './logger.js';
import { createTestDatabase } from './test-db.js';

const folder = mkdtempSync(join(tmpdir(), 'crash-test-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

/**
 * #1539, PLT-006 item 1 and PRV-005 item 3: an error nobody caught leaves one JSON line without its message or values,
 * is reported through the Sentry filter, and ends the process with a non-zero code.
 */

// Synthetic data (docs/05-slovak.md). A first name ending in "at" on purpose: Sentry's parser reads "at …" as a stack line.
const NAME = 'Donat Kováč';

type TestDb = Awaited<ReturnType<typeof createTestDatabase>>;
let database: TestDb;
beforeAll(async () => {
  database = await createTestDatabase();
});
afterAll(async () => {
  await database?.cleanup();
});

/** Drizzle's own error for a refused insert: its message and `params` hold the name. */
async function drizzleError(): Promise<Error> {
  const err = await database.db.execute(sql`insert into no_such_table (name) values (${NAME})`).then(
    () => null,
    (e: unknown) => e as Error,
  );
  expect(err!.message).toContain(NAME);
  return err!;
}

function install(sentry: CrashHandlerOptions['sentry'] = null) {
  const lines: string[] = [];
  const target = new EventEmitter();
  const exit = vi.fn();
  const remove = installCrashHandlers({
    logger: createLogger((line) => lines.push(line)),
    sentry,
    target: target as unknown as CrashHandlerOptions['target'],
    exit,
  });
  return { lines, target, exit, remove };
}

describe('#1539 PRV-005 AC3: what a log line says about an error', () => {
  it('PRV-005 AC3: a Drizzle error gives its class, code and stack positions, never the name', async () => {
    const err = await drizzleError();
    expect(errorClass(err)).toBe('DrizzleQueryError');
    expect(errorCode(err)).toBe('42P01');
    const positions = stackPositions(err);
    expect(positions.length).toBeGreaterThan(0);
    for (const position of positions) expect(position).toMatch(/^(\/|node:|[A-Z]:).*:\d+:\d+$/);
    expect(JSON.stringify(positions)).not.toContain('Kováč');
  });

  it('PRV-005 AC3: a message whose lines look like stack lines, a code with a name in it and a thrown string leave nothing', () => {
    const err = Object.assign(new RangeError(`bad\n    at ${NAME} (/tmp/${NAME}.js:1:2)`), { code: NAME });
    expect(errorClass(err)).toBe('RangeError');
    expect(errorCode(err)).toBeUndefined();
    expect(stackPositions(err).join()).not.toContain('Kováč');
    expect(stackPositions(err).join()).toContain('crash.test');

    expect([errorClass(NAME), errorCode(NAME), stackPositions(NAME)]).toEqual(['string', undefined, []]);
    expect([errorClass(null), errorCode(null), stackPositions(null)]).toEqual(['null', undefined, []]);
  });

  it('PRV-005 AC3: the copy given to Sentry holds the class, code and stack of the error and its cause, never a message', async () => {
    const copy = safeError(await drizzleError());
    const cause = copy.cause as Error;
    expect([copy.name, copy.message, cause.name, cause.message]).toEqual(['DrizzleQueryError', '42P01', 'DatabaseError', '42P01']);
    for (const text of [copy.stack!, cause.stack!]) {
      expect(text).toMatch(/\n\s+at .+:\d+:\d+/);
      expect(text).not.toContain('Kováč');
      expect(text).not.toContain('no_such_table');
    }
    expect(safeError(NAME)).toMatchObject({ name: 'string', message: '', stack: 'string' });
  });

  it('PRV-005 AC3: positions are read from plain, async and named stack lines', () => {
    const err = new Error('x');
    err.stack = [
      'Error: x',
      '    at save (file:///app/dist/a.js:1:2)',
      '    at async file:///app/dist/b.js:3:4',
      '    at /app/dist/c.js:5:6',
      '    at async Promise.all (index 0)',
      '    at process.processTicksAndRejections (node:internal/process/task_queues:105:5)',
    ].join('\n');
    expect(stackPositions(err)).toEqual([
      '/app/dist/a.js:1:2',
      '/app/dist/b.js:3:4',
      '/app/dist/c.js:5:6',
      'node:internal/process/task_queues:105:5',
    ]);
    expect(stackPositions(err, 1)).toEqual(['/app/dist/a.js:1:2']);
  });
});

describe('#1539 PLT-006 AC1: the crash handlers', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('PLT-006 AC1: with Sentry off, one line is written and the process ends at once with code 1; a second error adds nothing', async () => {
    const { lines, target, exit, remove } = install();
    target.emit('unhandledRejection', await drizzleError());
    target.emit('uncaughtException', new Error('second'));

    expect(exit.mock.calls).toEqual([[1]]);
    expect(lines).toHaveLength(1);
    const line = JSON.parse(lines[0]!) as { stack: string[] };
    expect(line).toMatchObject({
      level: 'error',
      msg: 'server crashed',
      origin: 'unhandledRejection',
      error: 'DrizzleQueryError',
      code: '42P01',
    });
    expect(line.stack.length).toBeGreaterThan(0);
    expect(lines[0]).not.toContain('Kováč');
    // A shutdown that is already running ends with this code too.
    expect((target as { exitCode?: number }).exitCode).toBe(1);

    remove();
    expect(target.eventNames()).toEqual([]);
  });

  it('PLT-006 AC1: the process waits for the report, but at most 2 seconds', () => {
    vi.useFakeTimers();
    const reportCrash = vi.fn();
    const flush = vi.fn(() => new Promise<boolean>(() => {}));
    const { target, exit } = install({ reportCrash, flush });
    const err = new Error(NAME);
    target.emit('uncaughtException', err);

    expect(reportCrash.mock.calls).toEqual([[err, 'uncaughtException']]);
    expect(flush).toHaveBeenCalledWith(2000);
    vi.advanceTimersByTime(CRASH_FLUSH_MS - 1);
    expect(exit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(exit.mock.calls).toEqual([[1]]);
  });

  it('PLT-006 AC1: a report that fails still ends the process', () => {
    const { lines, target, exit } = install({
      reportCrash: () => {
        throw new Error(NAME);
      },
      flush: async () => true,
    });
    target.emit('uncaughtException', new Error('x'));
    expect(exit.mock.calls).toEqual([[1]]);
    expect(lines).toHaveLength(1);
  });
});

describe('#1539 PLT-006 AC1, PRV-005 AC3: the real server', () => {
  const isBuiltJs = import.meta.url.endsWith('.js');
  let sentry: Server;
  let envelopes: string[];
  /** Set to hold Sentry's answers back until it is resolved. */
  let answerAfter: Promise<void> | undefined;
  beforeAll(async () => {
    sentry = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += String(chunk)));
      req.on('end', () => {
        envelopes.push(body);
        void Promise.resolve(answerAfter).then(() => res.end('{}'));
      });
    });
    await new Promise<void>((done) => sentry.listen(0, '127.0.0.1', done));
  });
  afterAll(async () => {
    await new Promise((done) => sentry.close(done));
  });

  /** A port that is free now (the server refuses port 0). */
  async function freePort(): Promise<number> {
    const probe = createServer();
    await new Promise<void>((done) => probe.listen(0, done));
    const { port } = probe.address() as AddressInfo;
    await new Promise((done) => probe.close(done));
    return port;
  }

  /** Start `index.ts`, make it fail once it listens, and return all it wrote and how it ended. */
  async function crashServer(kind: 'exception' | 'rejection', sigtermWhileReporting = false) {
    envelopes = [];
    let answer = () => {};
    answerAfter = sigtermWhileReporting ? new Promise((done) => (answer = done)) : undefined;
    const port = await freePort();
    const file = (name: string) => fileURLToPath(new URL(`${name}${isBuiltJs ? '.js' : '.ts'}`, import.meta.url));
    const child = spawn(
      process.execPath,
      [...(isBuiltJs ? [] : ['--import', 'tsx']), '--import', file('./crash-trigger.test-util'), file('../index')],
      {
        env: {
          ...process.env,
          NODE_ENV: 'development',
          PORT: String(port),
          DATABASE_URL: database.connectionString,
          SENTRY_DSN: `http://testkey@127.0.0.1:${(sentry.address() as AddressInfo).port}/42`,
          // Its own temporary folder, so its report count starts new.
          TMPDIR: mkdtempSync(join(folder, 'count-')),
          CRASH_TEST_KIND: kind,
          CRASH_TEST_NAME: NAME,
        },
      },
    );
    let out = '';
    let triggered = false;
    let terminated = false;
    const read = (chunk: Buffer) => {
      out += chunk.toString();
      if (!triggered && out.includes('server listening')) {
        triggered = true;
        child.kill('SIGUSR2');
      }
      if (sigtermWhileReporting && !terminated && out.includes('server crashed')) {
        terminated = true;
        child.kill('SIGTERM');
      }
      if (out.includes('server shutting down')) answer();
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    const code = await new Promise<number | null>((done) => child.on('close', done));
    return { out, code };
  }

  it.each([
    ['rejection', 'unhandledRejection', 'DrizzleQueryError', '42P01'],
    ['exception', 'uncaughtException', 'TypeError', undefined],
  ] as const)(
    'PRV-005 AC3: an uncaught %s with a name in it ends the server with code 1, one JSON line and one report, without the name',
    async (kind, origin, error, code) => {
      const result = await crashServer(kind);
      expect(result.code).toBe(1);

      const crashLines = result.out.split('\n').filter((line) => line.includes('server crashed'));
      expect(crashLines).toHaveLength(1);
      const line = JSON.parse(crashLines[0]!) as { code?: string; stack: string[] };
      expect(line).toMatchObject({ level: 'error', origin, error });
      expect(line.code).toBe(code);
      expect(line.stack.length).toBeGreaterThan(0);
      expect(result.out).not.toContain('Kováč');
      expect(result.out).not.toContain('no_such_table');

      const reports = envelopes.filter((body) => body.includes('"exception"'));
      expect(reports).toHaveLength(1);
      const event = reports[0]!
        .split('\n')
        .map((part) => JSON.parse(part) as Record<string, unknown>)
        .find((part) => 'exception' in part)!;
      expect(event.level).toBe('fatal');
      expect(event.tags).toEqual({ origin, ...(code ? { code } : {}) });
      expect(reports[0]).not.toContain('Kováč');
      expect(reports[0]).not.toContain('no_such_table');
      expect(reports[0]).toContain(`"type":"${error}"`);
    },
  );

  it('PLT-006 AC1: a SIGTERM while the crash is being reported still ends the server with a non-zero code', async () => {
    const result = await crashServer('exception', true);
    expect(result.out).toContain('"msg":"server shutting down",');
    expect(result.code).toBe(1);
  });
});
