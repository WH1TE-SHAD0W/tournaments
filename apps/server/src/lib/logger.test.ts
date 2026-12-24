import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it, vi } from 'vitest';
import { Hono } from 'hono';
import { createApp } from '../app.js';
import { createLogger, requestLogger, SLOW_REQUEST_MS } from './logger.js';
import { redact, redactObject } from './redact.js';
import { createTestDatabase } from './test-db.js';

/** The id the web app sends is a UUID; any other text is replaced (#1540, `request-id.test.ts`). */
const REQUEST_ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

describe('redact and structured request logger (PRV-005)', () => {
  it('PRV-005 AC3: redact masks emails, phone numbers, query tokens and path tokens while keeping Slovak diacritics intact', () => {
    const input =
      'Hráč Ján Novák (jan.novak@example.test, +421 903 123 456 / 0903 123 456) ' +
      'opened https://turnaj.example.test/p/tok-abc-123?t=win-key-1&token=tok-xyz-2&key=reg-key-3 ' +
      'and /r/reg-key-path-4 on 2026-12-14 — Príliš žltý kôň úpel ďábelské ódy';

    const out = redact(input);

    assert.equal(out.includes('jan.novak@example.test'), false);
    assert.equal(out.includes('+421 903 123 456'), false);
    assert.equal(out.includes('0903 123 456'), false);
    assert.equal(out.includes('tok-abc-123'), false);
    assert.equal(out.includes('win-key-1'), false);
    assert.equal(out.includes('tok-xyz-2'), false);
    assert.equal(out.includes('reg-key-3'), false);
    assert.equal(out.includes('reg-key-path-4'), false);

    assert.match(out, /\[redacted-email\]/);
    assert.match(out, /\[redacted-phone\]/);
    assert.match(out, /\/p\/\[redacted\]/);
    assert.match(out, /\/r\/\[redacted\]/);
    assert.match(out, /\?t=\[redacted\]&token=\[redacted\]&key=\[redacted\]/);
    assert.equal(out.includes('2026-12-14'), true);
    assert.equal(out.includes('Príliš žltý kôň úpel ďábelské ódy'), true);
  });

  it('PRV-005 AC3: redactObject strips and masks all sensitive keys recursively', () => {
    const payload = {
      id: 42,
      matchId: 17,
      name: 'Ján Novák',
      fullName: 'Mária Kováčová',
      firstName: 'Peter',
      lastName: 'Novák',
      refereeName: 'Martin Tóth',
      token: 'personal-token-123',
      key: 'secret-key-456',
      registrationKey: 'reg-key-789',
      pin: '4321',
      password: 'secret-password',
      email: 'maria.kovacova@example.test',
      phone: '+421 903 555 666',
      cookie: 'sid=cookie-secret',
      authorization: 'Bearer auth-secret',
      query: 'token=query-secret',
      nested: [
        {
          playerId: 7,
          fullName: 'Lucia Szabová',
          note: 'call +421 902 111 222 or lucia@example.test',
        },
      ],
    };

    const safe = redactObject(payload);
    const serialized = JSON.stringify(safe);

    assert.equal(safe.id, 42);
    assert.equal(safe.matchId, 17);
    assert.equal(safe.name, '[redacted]');
    assert.equal(safe.fullName, '[redacted]');
    assert.equal(safe.firstName, '[redacted]');
    assert.equal(safe.lastName, '[redacted]');
    assert.equal(safe.refereeName, '[redacted]');
    assert.equal(safe.token, '[redacted]');
    assert.equal(safe.key, '[redacted]');
    assert.equal(safe.registrationKey, '[redacted]');
    assert.equal(safe.pin, '[redacted]');
    assert.equal(safe.password, '[redacted]');
    assert.equal(safe.email, '[redacted]');
    assert.equal(safe.phone, '[redacted]');
    assert.equal(safe.cookie, '[redacted]');
    assert.equal(safe.authorization, '[redacted]');
    assert.equal(safe.query, '[redacted]');

    for (const secret of [
      'Ján Novák',
      'Mária Kováčová',
      'Peter',
      'Novák',
      'Martin Tóth',
      'Lucia Szabová',
      'personal-token-123',
      'secret-key-456',
      'reg-key-789',
      '4321',
      'secret-password',
      'maria.kovacova@example.test',
      'lucia@example.test',
      '+421 903 555 666',
      '+421 902 111 222',
      'cookie-secret',
      'auth-secret',
      'query-secret',
    ]) {
      assert.equal(
        serialized.includes(secret),
        false,
        `expected serialized log object not to contain "${secret}"`,
      );
    }
  });

  it('PRV-005 AC3: createLogger redacts messages and metadata while preserving safe IDs and UUIDs', () => {
    const lines: string[] = [];
    const logger = createLogger((line) => lines.push(line));
    const reqId = '550e8400-e29b-41d4-a716-446655440000';

    logger.info('player.registered id=42 email=jan.novak@example.test', {
      id: 42,
      requestId: reqId,
      name: 'Ján Novák',
      token: 'tok-999',
    });

    assert.equal(lines.length, 1);
    const parsed = JSON.parse(lines[0]!) as Record<string, unknown>;
    assert.equal(parsed.level, 'info');
    assert.equal(parsed.id, 42);
    assert.equal(parsed.requestId, reqId);
    assert.equal(parsed.name, '[redacted]');
    assert.equal(parsed.token, '[redacted]');
    assert.equal(parsed.msg, 'player.registered id=42 email=[redacted-email]');
    assert.equal(lines[0]!.includes('Ján Novák'), false);
    assert.equal(lines[0]!.includes('tok-999'), false);
    assert.equal(lines[0]!.includes('jan.novak@example.test'), false);
  });

  it('PRV-005 AC3: requestLogger omits query strings, cookies, bodies, names, tokens, keys and PIN', async () => {
    const lines: string[] = [];
    const logger = createLogger((line) => lines.push(line));
    const app = new Hono()
      .use('*', requestLogger(logger))
      .post('/api/register', async (c) => {
        await c.req.json();
        return c.json({ ok: true }, 201);
      })
      // Refused, so that they are logged: a good, fast GET writes no line (#1537).
      .get('/p/:token', (c) => c.json({ ok: false }, 404))
      .get('/r/:key', (c) => c.json({ ok: false }, 404));

    await app.request(
      'http://localhost/api/register?t=win-key-111&token=personal-tok-222&key=reg-key-333&pin=4321&name=J%C3%A1n+Nov%C3%A1k',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: 'ref_pin=4321; sid=cookie-secret-555',
          authorization: 'Bearer auth-secret-666',
          'x-request-id': REQUEST_ID,
        },
        body: JSON.stringify({
          name: 'Ján Novák',
          fullName: 'Ján Novák',
          email: 'jan.novak@example.test',
          phone: '+421 903 123 456',
          pin: '4321',
          registrationKey: 'reg-key-333',
          token: 'personal-tok-222',
        }),
      },
    );

    await app.request('http://localhost/p/tok-player-secret-999?token=tok-q', {
      headers: { 'x-request-id': 'req-103-player' },
    });

    await app.request('http://localhost/r/reg-key-secret-888?key=key-q', {
      headers: { 'x-request-id': 'req-103-reg' },
    });

    assert.equal(lines.length, 3);

    const registerLog = JSON.parse(lines[0]!) as Record<string, unknown>;
    assert.deepEqual(Object.keys(registerLog).sort(), [
      'durationMs',
      'level',
      'method',
      'path',
      'requestId',
      'status',
      'ts',
    ]);
    assert.equal(registerLog.level, 'info');
    assert.equal(registerLog.method, 'POST');
    assert.equal(registerLog.path, '/api/register');
    assert.equal(registerLog.status, 201);
    assert.equal(registerLog.requestId, REQUEST_ID);
    assert.equal(typeof registerLog.durationMs, 'number');
    assert.equal(typeof registerLog.ts, 'string');

    const playerLog = JSON.parse(lines[1]!) as Record<string, unknown>;
    assert.equal(playerLog.path, '/p/[redacted]');

    const regLog = JSON.parse(lines[2]!) as Record<string, unknown>;
    assert.equal(regLog.path, '/r/[redacted]');

    const combinedLogs = lines.join('\n');
    for (const forbidden of [
      'Ján Novák',
      'J%C3%A1n',
      'win-key-111',
      'personal-tok-222',
      'reg-key-333',
      '4321',
      'cookie-secret-555',
      'auth-secret-666',
      'jan.novak@example.test',
      '+421 903 123 456',
      'tok-player-secret-999',
      'tok-q',
      'reg-key-secret-888',
      'key-q',
    ]) {
      assert.equal(
        combinedLogs.includes(forbidden),
        false,
        `expected logs not to contain "${forbidden}"`,
      );
    }
  });

  it('PRV-005 AC3: createApp wires requestLogger and logs safe metadata for API requests', async () => {
    const lines: string[] = [];
    const logger = createLogger((line) => lines.push(line));
    const app = createApp({ logger });

    const res = await app.request(
      'http://localhost/api/missing?token=secret-tok-123&name=J%C3%A1n+Nov%C3%A1k',
      {
        headers: {
          cookie: 'sid=secret-cookie',
          'x-request-id': REQUEST_ID,
        },
      },
    );

    assert.equal(res.status, 404);
    assert.equal(lines.length, 1);

    const entry = JSON.parse(lines[0]!) as Record<string, unknown>;
    assert.equal(entry.level, 'warn');
    assert.equal(entry.method, 'GET');
    assert.equal(entry.path, '/api/missing');
    assert.equal(entry.status, 404);
    assert.equal(entry.requestId, REQUEST_ID);
    assert.equal(lines[0]!.includes('secret-tok-123'), false);
    assert.equal(lines[0]!.includes('secret-cookie'), false);
    assert.equal(lines[0]!.includes('Ján Novák'), false);
  });
});

describe('the request log keeps what explains a problem (#1537, PLT-006, LIV-010)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** An app that answers with the status in the path, and the lines it logged. */
  function app() {
    const lines: string[] = [];
    const hono = new Hono().use('*', requestLogger(createLogger((line) => lines.push(line)))).all('/:status', (c) => {
      return c.body(null, Number(c.req.param('status')) as 200);
    });
    const logged = () => lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    return { hono, logged };
  }

  /** The next request takes this long by the logger's own clock. */
  function takes(ms: number) {
    vi.spyOn(performance, 'now').mockReturnValueOnce(5000).mockReturnValueOnce(5000 + ms);
  }

  it('PLT-006: a good GET or HEAD in under a second writes no line', async () => {
    const { hono, logged } = app();
    for (const method of ['GET', 'HEAD']) {
      for (const status of [200, 204, 302, 304]) {
        takes(SLOW_REQUEST_MS - 1);
        assert.equal((await hono.request(`/${status}`, { method })).status, status);
      }
    }
    assert.deepEqual(logged(), []);
  });

  it('PLT-006: a change, a 4xx, a 5xx and a GET of a second or more each write exactly one line', async () => {
    const { hono, logged } = app();
    const cases: Array<[string, number, number, string]> = [
      ['POST', 200, 5, 'info'],
      ['PUT', 200, 5, 'info'],
      ['PATCH', 200, 5, 'info'],
      ['DELETE', 204, 5, 'info'],
      ['GET', 400, 5, 'warn'],
      ['GET', 404, 5, 'warn'],
      ['HEAD', 404, 5, 'warn'],
      ['GET', 500, 5, 'error'],
      ['GET', 503, 5, 'error'],
      ['GET', 200, SLOW_REQUEST_MS, 'info'],
      ['GET', 304, 4200, 'info'],
    ];
    for (const [method, status, ms] of cases) {
      takes(ms);
      await hono.request(`/${status}`, { method });
    }
    assert.deepEqual(
      logged().map((line) => [line.method, line.status, line.durationMs, line.level]),
      cases,
    );
  });

  it('LIV-010: in the real app the pages, files and API reads write nothing, and a refused read and a change one line each', async () => {
    const staticDir = mkdtempSync(join(tmpdir(), 'tournaments-log-'));
    const ctx = await createTestDatabase();
    try {
      writeFileSync(join(staticDir, 'index.html'), '<!doctype html><html></html>');
      mkdirSync(join(staticDir, 'assets'));
      writeFileSync(join(staticDir, 'assets', 'index-abc123.js'), "console.log('ok');");
      const lines: string[] = [];
      const real = createApp({ staticDir, db: ctx.db, logger: createLogger((line) => lines.push(line)) });
      // A stopped clock, so that a slow machine does not make one of them a slow request.
      const clock = vi.spyOn(performance, 'now').mockReturnValue(5000);
      for (const path of ['/', '/turnaje', '/assets/index-abc123.js', '/api/config', '/api/public/tournaments']) {
        assert.equal((await real.request(path)).status, 200, path);
      }
      clock.mockRestore();
      assert.deepEqual(lines, []);

      assert.equal((await real.request('/api/player?token=test-token-not-real')).status, 404);
      const signIn = await real.request('/api/referee/signin', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pin: '1234' }),
      });
      const logged = lines.map((line) => JSON.parse(line) as Record<string, unknown>).filter((line) => 'durationMs' in line);
      assert.deepEqual(
        logged.map((line) => [line.method, line.path, line.status]),
        [
          ['GET', '/api/player', 404],
          ['POST', '/api/referee/signin', signIn.status],
        ],
      );
      assert.equal(lines.join().includes('test-token-not-real'), false);
    } finally {
      await ctx.cleanup();
      rmSync(staticDir, { recursive: true, force: true });
    }
  });
});
