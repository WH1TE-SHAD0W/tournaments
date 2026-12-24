import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Hono, type Env, type Schema } from 'hono';
import { createApp } from '../app.js';
import { createTestDatabase, type TestDatabase } from './test-db.js';
import { ERROR_CODES, registerErrorHandlers } from './errors.js';
import { createLogger, createLogReporter } from './logger.js';
import { createRegistrationRoutes } from '../modules/registration/routes.js';
import { createAuditRoutes } from '../modules/audit/routes.js';
import { createAdminExportRoutes } from '../modules/admin/routes.js';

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
