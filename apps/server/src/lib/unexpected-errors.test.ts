import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTransport } from '@sentry/core';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Hono, type Env, type Schema } from 'hono';
import { createApp } from '../app.js';
import { createTestDatabase, type TestDatabase } from './test-db.js';
import { AppError, ERROR_CODES, registerErrorHandlers } from './errors.js';
import { createLogger, createLogReporter, requestLogger } from './logger.js';
import { combineReporters, createSentryReporter } from './sentry.js';
import { createRegistrationRoutes } from '../modules/registration/routes.js';
import { createAuditRoutes } from '../modules/audit/routes.js';
import { createAdminExportRoutes } from '../modules/admin/routes.js';
import { createAdminAccount } from '../modules/auth/create-admin.js';

/**
 * #756, PLT-006 item 1: a route handles only the errors it expects; anything else reaches the shared
 * handler, which answers `500 INTERNAL_ERROR` and reports the error exactly once. The failing database
 * is a real Postgres database without the migrations, so every query fails with "relation does not
 * exist".
 */

// Synthetic data (docs/05-slovak.md); a generated key, never a literal secret.
const NAME = 'Mária Kováčová';
const PHONE = '+421 900 123 456';
const KEY = `key-${crypto.randomUUID()}`;

let failing: TestDatabase;

beforeAll(async () => {
  failing = await createTestDatabase({ migrate: false });
});

afterAll(async () => {
  await failing?.cleanup();
});

/** One router behind the shared handler, with a reporter that counts and a log reporter that records lines. */
function mount<E extends Env, S extends Schema, B extends string>(path: string, router: Hono<E, S, B>) {
  const reported: unknown[] = [];
  const lines: string[] = [];
  const logReporter = createLogReporter(createLogger((line) => lines.push(line)));
  const app = registerErrorHandlers(new Hono().route(path, router), {
    report: (err, c) => {
      reported.push(err);
      logReporter(err, c);
    },
  });
  return { app, reported, lines };
}

async function expectInternalError(res: Response) {
  expect(res.status).toBe(500);
  expect(await res.json()).toEqual({ code: ERROR_CODES.INTERNAL_ERROR });
}

function expectNoPersonalData(lines: string[]) {
  const text = lines.join('\n');
  expect(text).not.toContain('Kováčová');
  expect(text).not.toContain('Mária');
  expect(text).not.toContain('900 123');
  expect(text).not.toContain(KEY);
  // The database's own message ("relation … does not exist") is not sent on either.
  expect(text).not.toContain('does not exist');
}

describe('#756 PLT-006 AC1: unexpected errors reach the shared handler and are reported once', () => {
  it('PLT-006 AC1: registration — a failing database while listing players answers 500 and is reported once, without personal data', async () => {
    const { app, reported, lines } = mount('/api/admin/players', createRegistrationRoutes(failing.db));

    await expectInternalError(await app.request(`/api/admin/players?q=${encodeURIComponent(NAME)}`));
    expect(reported).toHaveLength(1);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toMatchObject({ level: 'error', msg: 'unexpected error', method: 'GET', path: '/api/admin/players' });
    expectNoPersonalData(lines);

    await expectInternalError(await app.request('/api/admin/players/duplicates'));
    expect(reported).toHaveLength(2);
  });

  it('PLT-006 AC1: registration — a failing database while adding a player answers 500 and is reported once, without the name or phone', async () => {
    const { app, reported, lines } = mount('/api/admin/players', createRegistrationRoutes(failing.db));

    const res = await app.request('/api/admin/players', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-request-id': `req-${crypto.randomUUID()}` },
      body: JSON.stringify({ name: NAME, age: 30, sex: 'F', phone: PHONE }),
    });
    await expectInternalError(res);
    expect(reported).toHaveLength(1);
    expectNoPersonalData(lines);
  });

  it('PLT-006 AC1: audit — a failing database while listing the audit log answers 500 and is reported once', async () => {
    const { app, reported, lines } = mount('/api/admin/audit', createAuditRoutes(failing.db));

    await expectInternalError(await app.request('/api/admin/audit'));
    expect(reported).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toMatchObject({ msg: 'unexpected error', code: '42P01', path: '/api/admin/audit' });
    expectNoPersonalData(lines);
  });

  it('PLT-006 AC1: admin export — a failing database while exporting matches answers 500 and is reported once', async () => {
    const { app, reported, lines } = mount('/api/admin/export', createAdminExportRoutes(failing.db));

    await expectInternalError(await app.request('/api/admin/export/matches.csv'));
    expect(reported).toHaveLength(1);
    expectNoPersonalData(lines);
  });

  it('PLT-006 AC1: an expected error is answered by the route and not reported', async () => {
    const ok = await createTestDatabase();
    try {
      const { app, reported } = mount('/api/admin/players', createRegistrationRoutes(ok.db));
      const res = await app.request(`/api/admin/players/${crypto.randomUUID()}/accept`, {
        method: 'POST',
        headers: { 'x-request-id': `req-${crypto.randomUUID()}` },
      });
      expect(res.status).toBe(404);
      expect(reported).toHaveLength(0);
    } finally {
      await ok.cleanup();
    }
  });

  it('PLT-006 AC1: a reporter that throws does not change the 500 answer', async () => {
    const app = registerErrorHandlers(new Hono().route('/api/admin/audit', createAuditRoutes(failing.db)), {
      report: () => {
        throw new Error('reporter down');
      },
    });
    await expectInternalError(await app.request('/api/admin/audit'));
  });

  it('PLT-006 AC1: the app reports through its logger by default — the public registration check logs one line, without the key', async () => {
    const lines: string[] = [];
    const app = createApp({ db: failing.db, staticDir: '__nonexistent_static_dir__', logger: createLogger((line) => lines.push(line)) });

    await expectInternalError(await app.request(`/api/register?t=${KEY}`));
    const reports = lines.filter((line) => JSON.parse(line).msg === 'unexpected error');
    expect(reports).toHaveLength(1);
    expect(JSON.parse(reports[0]!)).toMatchObject({ method: 'GET', path: '/api/register' });
    expectNoPersonalData(lines);
  });

  it('PLT-006 AC1: a reporter passed to the app gets each unexpected error once', async () => {
    const reported: unknown[] = [];
    const app = createApp({
      db: failing.db,
      staticDir: '__nonexistent_static_dir__',
      logger: createLogger(() => {}),
      reportError: (err) => reported.push(err),
    });

    await expectInternalError(await app.request(`/api/register?t=${KEY}`));
    expect(reported).toHaveLength(1);
  });

  it('PLT-006 AC1: a public read that fails in the database is logged with its class, code and path and reported once, without the token (#1538)', async () => {
    const lines: string[] = [];
    const reported: unknown[] = [];
    const logger = createLogger((line) => lines.push(line));
    const app = createApp({
      db: failing.db,
      staticDir: '__nonexistent_static_dir__',
      logger,
      reportError: (err, c) => {
        reported.push(err);
        createLogReporter(logger)(err, c);
      },
    });

    for (const path of ['/api/player', '/api/public/tournaments', '/api/public/tournament', '/api/public/tables', '/api/public/t/abc/tournament']) {
      lines.length = 0;
      reported.length = 0;
      const res = await app.request(`${path}?token=${KEY}`);
      await expectInternalError(res);
      expect(res.headers.get('cache-control'), path).toBe('no-store');
      expect(reported, path).toHaveLength(1);
      const errors = lines.map((line) => JSON.parse(line) as { msg?: string }).filter((line) => line.msg !== undefined);
      expect(errors).toEqual([
        expect.objectContaining({ msg: 'unexpected error', error: 'DrizzleQueryError', code: '42P01', method: 'GET', path }),
      ]);
      expectNoPersonalData(lines);
    }
  });
});

describe('#1579 PLT-006 AC5: outages, sign-in errors and deliberate 500s reach Sentry', () => {
  const EMAIL = 'maria.kovacova@example.test';
  const PASSWORD = 'test-password-not-real-1';
  const JSON_HEADERS = { 'Content-Type': 'application/json' };
  let ready: TestDatabase;
  let folder: string;
  let files = 0;

  beforeAll(async () => {
    ready = await createTestDatabase();
    folder = mkdtempSync(join(tmpdir(), 'unexpected-errors-'));
  });
  afterAll(async () => {
    await ready?.cleanup();
    rmSync(folder, { recursive: true, force: true });
  });

  /** The app's log and Sentry's transport; `later` moves the clock of the report limit. */
  function sentry() {
    let at = Date.parse('2026-12-29T08:00:00Z');
    const lines: string[] = [];
    const bodies: string[] = [];
    const logger = createLogger((line) => lines.push(line));
    const reporter = createSentryReporter({
      dsn: 'https://testkey@o0.ingest.example.test/42',
      logger,
      countFile: join(folder, `count-${(files += 1)}.json`),
      now: () => at,
      transport: (options) =>
        createTransport(options, async (request) => {
          bodies.push(typeof request.body === 'string' ? request.body : new TextDecoder().decode(request.body));
          return { statusCode: 200 };
        }),
    })!;
    type Event = { exception?: { values: Array<{ type: string }> }; tags: Record<string, string>; fingerprint?: string[] };
    return {
      logger,
      reporter,
      bodies,
      options: { logger, reportError: combineReporters(createLogReporter(logger), reporter.report), reportOutage: reporter.reportOutage },
      logged: () => lines.map((line) => JSON.parse(line) as Record<string, unknown>),
      later: (ms: number) => {
        at += ms;
      },
      events: async () => {
        await reporter.flush();
        return bodies.flatMap((body) => body.split('\n').map((line) => JSON.parse(line) as Event)).filter((item) => item.exception);
      },
    };
  }

  const post = (app: ReturnType<typeof createApp>, path: string, body: unknown, headers: Record<string, string> = {}) =>
    app.request(path, { method: 'POST', headers: { ...JSON_HEADERS, ...headers }, body: JSON.stringify(body) });

  /** Every query fails with this code, except those of the rate limits, which run before Better Auth does. */
  function breakDatabase() {
    const { pool } = ready;
    const query = pool.query.bind(pool) as (...args: unknown[]) => unknown;
    let code: string | undefined;
    const spy = vi.spyOn(pool, 'query').mockImplementation(((...args: unknown[]) => {
      const text = typeof args[0] === 'string' ? args[0] : (args[0] as { text: string }).text;
      if (!code || text.includes('rate_limits')) return query(...args);
      return Promise.reject(Object.assign(new Error(`cannot reach ${EMAIL}`), { code }));
    }) as never);
    return {
      with: (next: string | undefined) => {
        code = next;
      },
      restore: () => spy.mockRestore(),
    };
  }

  it('PLT-006 AC5: 100 requests that fail because the database is away, on two routes and in sign-in, with two codes, send one report a minute', async () => {
    const { options, events, later, logged, bodies } = sentry();
    const app = createApp({ db: ready.db, staticDir: '__nonexistent_static_dir__', ...options });
    const database = breakDatabase();
    try {
      const burst = async () => {
        for (let i = 0; i < 100; i += 1) {
          database.with(i % 2 ? '57P01' : 'ECONNREFUSED');
          const kind = i % 3;
          const res =
            kind === 0
              ? await app.request('/api/public/tournaments')
              : kind === 1
                ? await app.request('/api/public/t/abc/standings')
                : await post(app, '/api/auth/request-password-reset', { email: `hrac${i}@example.test` });
          // Better Auth's own answer stays a 500, and still counts as the outage.
          expect(res.status).toBe(kind === 2 ? 500 : 503);
        }
      };
      await burst();
      expect(await events()).toHaveLength(1);
      expect(logged().filter((line) => line.msg === 'database not available for a request')).toHaveLength(100);
      expect(logged().filter((line) => line.msg === 'unexpected error')).toHaveLength(0);
      later(59_999);
      await app.request('/api/public/tournaments');
      expect(await events()).toHaveLength(1);
      later(1);
      await post(app, '/api/auth/request-password-reset', { email: 'dalsi@example.test' });
      const sent = await events();
      expect(sent).toHaveLength(2);
      expect(sent.map((event) => event.fingerprint)).toEqual([['database-outage'], ['database-outage']]);
      expect(sent.map((event) => event.tags)).toMatchObject([
        { method: 'GET', path: '/api/public/tournaments', code: 'ECONNREFUSED' },
        // (a segment as long as a personal token is masked, this route's name too)
        { method: 'POST', path: '/api/auth/[redacted]', code: '57P01' },
      ]);
      expect(bodies.join('\n')).not.toMatch(/hrac\d|dalsi@|cannot reach|kovacova/);
    } finally {
      database.restore();
    }
  });

  it('PLT-006 AC5: a sign-out that answers 200 although the database is away counts as the outage', async () => {
    const { options, events } = sentry();
    const origin = 'http://localhost:3000';
    const app = createApp({
      db: ready.db,
      staticDir: '__nonexistent_static_dir__',
      authSettings: { appOrigin: origin, secret: 'test-secret-not-real-0123456789abcdef' },
      ...options,
    });
    await createAdminAccount(EMAIL, PASSWORD, NAME, ready.db);
    const signIn = await post(app, `${origin}/api/auth/sign-in/email`, { email: EMAIL, password: PASSWORD }, { origin });
    expect(signIn.status).toBe(200);
    const cookie = signIn.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ');
    const database = breakDatabase();
    try {
      database.with('ECONNREFUSED');
      expect((await post(app, `${origin}/api/auth/sign-out`, {}, { origin, cookie })).status).toBe(200);
    } finally {
      database.restore();
    }
    expect((await events()).map((event) => event.fingerprint)).toEqual([['database-outage']]);
  });

  it('PLT-006 AC5, PRV-005 AC3: a failing query during sign-in sends one report with the request id, the answer stays, and nothing holds the email', async () => {
    const { options, events, logged, bodies } = sentry();
    await failing.db.execute(sql`create table if not exists rate_limits (key text primary key, count int not null default 0, window_start timestamptz not null default now())`);
    const app = createApp({ db: failing.db, staticDir: '__nonexistent_static_dir__', ...options });
    const printed = vi.spyOn(console, 'error').mockImplementation(() => {});
    const written = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    let output: string;
    const cases = [
      ['/api/auth/sign-in/email', { email: EMAIL, password: PASSWORD }, 'BAD_REQUEST'],
      ['/api/auth/sign-up/email', { email: EMAIL, password: PASSWORD, name: NAME }, 'INTERNAL_ERROR'],
    ] as const;
    const ids = cases.map(() => crypto.randomUUID());
    try {
      for (const [i, [path, body, code]] of cases.entries()) {
        const res = await post(app, path, body, { 'x-request-id': ids[i]! });
        expect([res.status, await res.json()], path).toEqual([500, { code }]);
        expect(res.headers.get('x-request-id')).toBe(ids[i]);
      }
      output = JSON.stringify([printed.mock.calls.map((call) => call.map(String)), written.mock.calls.map((call) => String(call[0]))]);
    } finally {
      printed.mockRestore();
      written.mockRestore();
    }
    expect(output).toContain('Better Auth reported an error');
    expect((await events()).map((event) => event.tags)).toEqual(
      cases.map(([path], i) => ({ method: 'POST', path, code: '42P01', request_id: ids[i] })),
    );
    expect(logged().filter((line) => line.msg === 'unexpected error').map((line) => line.requestId)).toEqual(ids);
    for (const text of [output, JSON.stringify(logged()), bodies.join('\n')]) {
      expect(text).not.toContain(EMAIL);
      expect(text).not.toContain(PASSWORD);
      expect(text).not.toContain('Kováčová');
    }
  });

  it('PLT-006 AC7: the routes of sign-in are counted apart, the token of an emailed link not', async () => {
    const { options, events } = sentry();
    const app = createApp({ db: ready.db, staticDir: '__nonexistent_static_dir__', ...options });
    const database = breakDatabase();
    try {
      database.with('42P01');
      for (let i = 0; i < 5; i += 1) {
        expect((await post(app, '/api/auth/request-password-reset', { email: `apart${i}@example.test` })).status).toBe(500);
      }
      expect(await events()).toHaveLength(3);
      for (let i = 0; i < 5; i += 1) expect((await app.request(`/api/auth/reset-password/made-up-${i}?callbackURL=/x`)).status).toBe(500);
      expect(await events()).toHaveLength(6);
      expect((await post(app, '/api/auth/reset-password', { newPassword: PASSWORD, token: 'made-up' })).status).toBe(500);
      expect(await events()).toHaveLength(7);
    } finally {
      database.restore();
    }
  });

  it('PLT-006 AC5: a 500 raised on purpose sends one report with the request id; other refusals send none', async () => {
    const { logger, reporter, events, logged } = sentry();
    const app = registerErrorHandlers(
      new Hono()
        .use(requestLogger(logger))
        .get('/purpose', () => {
          throw new AppError(500, ERROR_CODES.INTERNAL_ERROR);
        })
        .get('/refused', () => {
          throw new AppError(409, ERROR_CODES.CONFLICT);
        })
        .get('/busy', () => {
          throw new AppError(503, ERROR_CODES.SERVER_BUSY);
        }),
      { logger, report: combineReporters(createLogReporter(logger), reporter.report), reportOutage: reporter.reportOutage },
    );
    const id = crypto.randomUUID();
    await expectInternalError(await app.request('/purpose', { headers: { 'x-request-id': id } }));
    expect((await app.request('/refused')).status).toBe(409);
    expect((await app.request('/busy')).status).toBe(503);
    const sent = await events();
    expect(sent.map((event) => [event.exception!.values[0]!.type, event.tags.path, event.tags.request_id])).toEqual([['AppError', '/purpose', id]]);
    expect(logged().filter((line) => line.msg === 'unexpected error')).toMatchObject([{ requestId: id, path: '/purpose' }]);
  });
});
