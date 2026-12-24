import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import { z } from 'zod';
import { createTransport, type ErrorEvent } from '@sentry/core';
import { createTestDatabase, type TestDatabase } from './test-db.js';
import { ERROR_CODES, registerErrorHandlers } from './errors.js';
import { createLogReporter, createLogger, requestLogger } from './logger.js';
import { combineReporters, createSentryReporter, dropBreadcrumb, scrubPath, scrubServerEvent, type SentryReporterOptions } from './sentry.js';
import { publicRoute } from '../modules/public/respond.js';
import { createRegistrationRoutes } from '../modules/registration/routes.js';

/**
 * #124, PLT-006 item 1 (server) and item 2, PRV-005 item 3: unexpected server errors go to Sentry
 * only when SENTRY_DSN is set, and what is sent holds no names, tokens, keys, the PIN, emails, phone
 * numbers, query strings, cookies or request bodies. The envelopes are caught by a test transport,
 * so nothing leaves the machine.
 */

// Synthetic: not a real key, a real project or a real host (docs/05-slovak.md for the names).
const DSN = 'https://testkey@o0.ingest.example.test/42';
const NAME = 'Mária Kováčová';
const EMAIL = 'maria.kovacova@example.test';
const PHONE = '+421 900 123 456';
const TOKEN = crypto.randomUUID().replaceAll('-', '');
const PIN = '482915';
const KEY = `key-${crypto.randomUUID()}`;

/** The report counts of this file's tests. */
let folder: string;
let files = 0;
beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'sentry-test-'));
});
afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});
/** A count of its own for each reporter, unless the test gives one. */
const newCountFile = () => join(folder, `count-${(files += 1)}.json`);
const silent = createLogger(() => {});

/** A Sentry reporter whose transport keeps every envelope body. */
function captured(options: Partial<SentryReporterOptions> = {}, bodies: string[] = []) {
  const reporter = createSentryReporter({
    dsn: DSN,
    environment: 'test',
    logger: silent,
    countFile: newCountFile(),
    ...options,
    transport: (options) =>
      createTransport(options, async (request) => {
        bodies.push(typeof request.body === 'string' ? request.body : new TextDecoder().decode(request.body));
        return { statusCode: 200 };
      }),
  })!;
  return { reporter, bodies };
}

/** The event items in what was sent. */
function sentEvents(bodies: string[]): Array<Record<string, unknown>> {
  const events: Array<Record<string, unknown>> = [];
  for (const body of bodies) {
    for (const line of body.split('\n')) {
      try {
        const parsed = JSON.parse(line) as Record<string, unknown>;
        if ('exception' in parsed) events.push(parsed);
      } catch {
        // header lines
      }
    }
  }
  return events;
}

function expectNoPersonalData(text: string) {
  for (const secret of [NAME, 'Kováčová', EMAIL, '900 123', TOKEN, PIN, KEY, 'testkey', 'sid=']) {
    expect(text).not.toContain(secret);
  }
}

describe('#124 PLT-006 item 1: Sentry on the server is optional', () => {
  it('PLT-006 AC1: with no SENTRY_DSN (unset, empty or blanks) no reporter is created and nothing is sent', () => {
    const off = { logger: silent, countFile: newCountFile() };
    expect(createSentryReporter(off)).toBeNull();
    expect(createSentryReporter({ ...off, dsn: null })).toBeNull();
    expect(createSentryReporter({ ...off, dsn: '   ' })).toBeNull();
    expect(existsSync(off.countFile)).toBe(false);
  });

  it('PLT-006 AC1: with a DSN the reporter installs no process handlers or module hooks', () => {
    const before = ['uncaughtException', 'unhandledRejection'].map((e) => process.listenerCount(e));
    captured();
    expect(['uncaughtException', 'unhandledRejection'].map((e) => process.listenerCount(e))).toEqual(before);
    expect((globalThis as { __SENTRY_ORCHESTRION__?: unknown }).__SENTRY_ORCHESTRION__).toBeUndefined();
  });

  it('PLT-006 AC1: combineReporters reports through each reporter, and one that throws does not stop the next', () => {
    const seen: string[] = [];
    const report = combineReporters(
      () => {
        throw new Error('down');
      },
      null,
      () => seen.push('second'),
    );
    report(new Error('x'), {} as never);
    expect(seen).toEqual(['second']);
  });
});

describe('#124 PLT-006 AC2, PRV-005 AC3: the server beforeSend filter', () => {
  it('PLT-006 AC2: a sample event loses the message, user, request body, cookies, headers, query string, extras, host and breadcrumbs', () => {
    const sample = {
      type: undefined,
      event_id: 'abc123',
      level: 'error',
      platform: 'node',
      server_name: 'staging-vm-1',
      message: `Hráč ${NAME} ${EMAIL}`,
      user: { id: '1', username: NAME, email: EMAIL, ip_address: '192.0.2.10' },
      extra: { body: { name: NAME, phone: PHONE } },
      tags: { method: 'POST', path: `/p/${TOKEN}`, player: NAME },
      request: {
        method: 'POST',
        url: `https://app.example.test/api/register?key=${KEY}&pin=${PIN}`,
        query_string: `key=${KEY}`,
        cookies: { sid: TOKEN },
        headers: { Cookie: `sid=${TOKEN}`, Authorization: `Bearer ${TOKEN}` },
        data: JSON.stringify({ name: NAME, email: EMAIL, phone: PHONE, pin: PIN }),
      },
      exception: {
        values: [
          {
            type: 'DatabaseError',
            value: `duplicate key value violates unique constraint: Key (name)=(${NAME})`,
            mechanism: { type: 'generic', handled: true, data: { name: NAME } },
            stacktrace: {
              frames: [
                {
                  filename: `/app/dist/modules/registration/service.js`,
                  function: 'registerPlayer',
                  lineno: 12,
                  colno: 4,
                  in_app: true,
                  context_line: `const name = '${NAME}'`,
                  pre_context: [EMAIL],
                  vars: { name: NAME, token: TOKEN },
                },
              ],
            },
          },
        ],
      },
      breadcrumbs: [{ category: 'console', message: `${NAME} ${PHONE}` }],
      contexts: { runtime: { name: 'node', version: 'v22' }, app: { name: NAME } },
    } as unknown as ErrorEvent;

    const out = scrubServerEvent(sample);
    expectNoPersonalData(JSON.stringify(out));
    expect(out.message).toBeUndefined();
    expect(out.user).toBeUndefined();
    expect(out.extra).toBeUndefined();
    expect(out.breadcrumbs).toBeUndefined();
    expect(out.server_name).toBeUndefined();
    expect(out.request).toEqual({ method: 'POST', url: '/api/register' });
    expect(out.tags).toEqual({ method: 'POST', path: '/p/[redacted]' });
    expect(out.exception?.values?.[0]).toEqual({
      type: 'DatabaseError',
      mechanism: { type: 'generic', handled: true },
      stacktrace: {
        frames: [
          { filename: '/app/dist/modules/registration/service.js', function: 'registerPlayer', lineno: 12, colno: 4, in_app: true },
        ],
      },
    });
    expect(out.contexts).toEqual({ runtime: { name: 'node', version: 'v22' } });
  });

  it('PRV-005 AC3: paths keep no query string, personal-link token, confirmation token, email or phone', () => {
    expect(scrubPath(`/api/player/${TOKEN}?t=${TOKEN}`)).toBe('/api/player/[redacted]');
    expect(scrubPath(`/p/${TOKEN}`)).toBe('/p/[redacted]');
    expect(scrubPath(`/t/7/register/confirmation/${TOKEN}#x`)).toBe('/t/7/register/confirmation/[redacted]');
    expect(scrubPath(`/api/admin/players/${EMAIL}`)).toBe('/api/admin/players/[redacted-email]');
    expect(scrubPath('/api/admin/players/0f8fad5b-d9cb-469f-a165-70867728950e')).toBe(
      '/api/admin/players/0f8fad5b-d9cb-469f-a165-70867728950e',
    );
  });

  it('PRV-005 AC3: the server sends no breadcrumbs', () => {
    expect(dropBreadcrumb({ category: 'console', message: NAME })).toBeNull();
  });
});

describe('#124 PLT-006 AC1, PRV-005 AC3: an unexpected error reaches Sentry once, scrubbed', () => {
  let failing: TestDatabase;

  beforeAll(async () => {
    failing = await createTestDatabase({ migrate: false });
  });

  afterAll(async () => {
    await failing?.cleanup();
  });

  it('PLT-006 AC1: a route that throws with a name, email, token and PIN in its message is reported once, without any of them', async () => {
    const { reporter, bodies } = captured();
    const app = registerErrorHandlers(
      new Hono().post('/p/:token', () => {
        throw new Error(`lookup failed for ${NAME} <${EMAIL}> pin ${PIN} token ${TOKEN}`);
      }),
      { report: reporter.report },
    );

    const res = await app.request(`/p/${TOKEN}?key=${KEY}&pin=${PIN}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: `sid=${TOKEN}`, Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ name: NAME, email: EMAIL, phone: PHONE, pin: PIN }),
    });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ code: ERROR_CODES.INTERNAL_ERROR });

    await reporter.flush();
    const events = sentEvents(bodies);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ tags: { method: 'POST', path: '/p/[redacted]' }, level: 'error' });
    expect((events[0]!.exception as { values: Array<{ type: string }> }).values[0]!.type).toBe('Error');
    expectNoPersonalData(bodies.join('\n'));
    expect(bodies.join('\n')).not.toContain('lookup failed');
  });

  it('PRV-005 AC3: a message whose lines look like stack lines sends no part of it, for a request and for a crash', async () => {
    const { reporter, bodies } = captured();
    const make = () => new Error(`Failed query\nparams: Donat Kováč,31\n    at Donat Kováč (/x/Kováč.js:1:2)`);
    const app = registerErrorHandlers(
      new Hono().get('/boom', () => {
        throw make();
      }),
      { report: reporter.report },
    );
    expect((await app.request('/boom')).status).toBe(500);
    reporter.reportCrash(make(), 'uncaughtException');
    await reporter.flush();

    const events = sentEvents(bodies) as unknown as ErrorEvent[];
    expect(events).toHaveLength(2);
    expect(JSON.stringify(events)).not.toMatch(/Kováč|Donat|Failed query/);
    for (const event of events) {
      const frames = event.exception!.values![0]!.stacktrace!.frames!;
      expect(frames.length).toBeGreaterThan(0);
      for (const frame of frames) expect(frame.filename).toMatch(/^(\/|node:|[A-Z]:)/);
    }
  });

  it('PLT-006 AC1: a public answer that fails its schema is reported once with issue codes and paths only (#1538)', async () => {
    const { reporter, bodies } = captured();
    const schema = z.strictObject({ players: z.array(z.strictObject({ name: z.string() })) });
    const app = registerErrorHandlers(
      new Hono().get('/bad', publicRoute(schema, async () => ({ players: [{ name: NAME, 'Kováčová': EMAIL }, { name: 7 }] }) as never)),
      { report: reporter.report },
    );
    expect((await app.request(`/bad?token=${TOKEN}`)).status).toBe(500);
    await reporter.flush();
    const events = sentEvents(bodies);
    expect(events).toHaveLength(1);
    expect(events[0]!.tags).toEqual({ method: 'GET', path: '/bad', issues: 'unrecognized_keys players.0, invalid_type players.1.name' });
    expectNoPersonalData(bodies.join('\n'));
  });

  it('PLT-006 AC1: two different public answers that fail their schemas in a row are both reported and grouped apart (#1538)', async () => {
    const { reporter, bodies } = captured();
    const app = registerErrorHandlers(
      new Hono()
        .get('/matches', publicRoute(z.strictObject({ round: z.number() }), async () => ({ round: NAME }) as never))
        .get('/standings', publicRoute(z.strictObject({ place: z.number() }), async () => ({ place: NAME }) as never)),
      { report: reporter.report },
    );
    for (const path of ['/matches', '/standings']) expect((await app.request(path)).status).toBe(500);
    await reporter.flush();
    const events = sentEvents(bodies);
    expect(events.map((event) => (event.tags as { path: string }).path)).toEqual(['/matches', '/standings']);
    expect(events.map((event) => event.fingerprint)).toEqual([
      ['PublicAnswerError', '/matches', 'invalid_type round'],
      ['PublicAnswerError', '/standings', 'invalid_type place'],
    ]);
    expectNoPersonalData(bodies.join('\n'));
  });

  it('PLT-006 AC1: a real database failure while adding a player is reported with its SQLSTATE, not the name, phone or SQL', async () => {
    const { reporter, bodies } = captured();
    const app = registerErrorHandlers(new Hono().route('/api/admin/players', createRegistrationRoutes(failing.db)), {
      report: reporter.report,
    });

    const res = await app.request(`/api/admin/players?q=${encodeURIComponent(NAME)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-request-id': `req-${crypto.randomUUID()}` },
      body: JSON.stringify({ name: NAME, age: 30, sex: 'F', phone: PHONE }),
    });
    expect(res.status).toBe(500);

    await reporter.flush();
    const events = sentEvents(bodies);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ tags: { method: 'POST', path: '/api/admin/players', code: '42P01' } });
    const text = bodies.join('\n');
    expectNoPersonalData(text);
    expect(text).not.toContain('does not exist');
    expect(text.toLowerCase()).not.toContain('insert into');
  });
});

describe('PLT-006 AC7: a server sends at most 10 reports an hour and 20 a day (#1578)', () => {
  const MINUTE = 60_000;
  const HOUR = 60 * MINUTE;
  const DAY = 24 * HOUR;
  const FIRST = '1b4e28ba-2fa1-4d3b-8e5a-6c1f0d9a7b32';
  const SECOND = '9c858901-8a57-4791-81fe-4c455b099bc9';

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: Date.parse('2026-12-29T08:00:00Z') });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Every report on its way has arrived (`flush` would wait for the test clock). */
  const delivered = () => new Promise((done) => setImmediate(done));

  /** One container: `restart()` is a new process on the same count file. */
  function server(countFile = newCountFile()) {
    const lines: Array<Record<string, unknown>> = [];
    const bodies: string[] = [];
    const logger = createLogger((line) => lines.push(JSON.parse(line) as Record<string, unknown>));
    let current: ReturnType<typeof captured>;
    let app: Hono;
    const restart = () => {
      // The old process's timers ended with it.
      vi.clearAllTimers();
      current = captured({ countFile, logger }, bodies);
      app = registerErrorHandlers(
        new Hono()
          .use(requestLogger(silent))
          .get('/api/matches/:id', (c) => {
            if (c.req.query('kind') === 'type') throw new TypeError('boom');
            throw Object.assign(new Error('boom'), c.req.query('code') ? { code: c.req.query('code') } : {});
          })
          .get('/api/other', () => {
            throw new Error('boom');
          }),
        { report: combineReporters(createLogReporter(logger), current.reporter.report) },
      );
    };
    restart();
    return {
      countFile,
      lines,
      restart,
      outage: (code: string) =>
        current.reporter.reportOutage(new Error(NAME, { cause: Object.assign(new Error(NAME), { code }) }), {
          req: { method: 'GET', path: '/api/other' },
        } as never),
      crash: (err: unknown) => current.reporter.reportCrash(err, 'uncaughtException'),
      fail: async (path: string) => {
        expect((await app.request(path)).status).toBe(500);
      },
      later: (ms: number) => vi.advanceTimersByTime(ms),
      sent: async () => {
        await delivered();
        return sentEvents(bodies).length;
      },
      held: () => lines.filter((line) => line.msg === 'sentry reports held back'),
    };
  }

  it('PLT-006 AC7: 500 failing requests of 20 kinds within an hour send 10 reports, and the log says how many were held back', async () => {
    const { fail, later, sent, lines, held } = server();
    for (let i = 0; i < 500; i += 1) {
      await fail(`/api/matches/${i % 2 ? FIRST : SECOND}?code=KIND${i % 20}`);
      later(7000);
    }
    expect(await sent()).toBe(10);
    expect(lines.filter((line) => line.msg === 'unexpected error')).toHaveLength(500);
    expect(held()).toEqual([]);
    later(HOUR);
    // Written by the clock alone, about no request.
    expect(held()).toMatchObject([{ level: 'warn', count: 490 }]);
    expect(held()[0]).not.toHaveProperty('requestId');
    later(3 * HOUR);
    expect(held()).toHaveLength(1);
  });

  it('PLT-006 AC7: a server that fails in many ways all day sends 20, and starts again a day after each report', async () => {
    const { fail, later, sent } = server();
    const hours = async (from: number, to: number) => {
      for (let i = from; i < to; i += 1) {
        await fail(`/api/matches/${FIRST}?code=KIND${i}`);
        later(HOUR / 4);
      }
    };
    await hours(0, 96);
    expect(await sent()).toBe(20);
    await hours(96, 100);
    expect(await sent()).toBe(24);
  });

  it('PLT-006 AC7: one fault sends 3 an hour and 6 a day, whatever the id in the path, and a different one is still sent', async () => {
    const { fail, later, sent } = server();
    for (let i = 0; i < 30; i += 1) await fail(`/api/matches/abc${i}%00`);
    expect(await sent()).toBe(3);
    later(HOUR - 1);
    await fail(`/api/matches/${FIRST}`);
    expect(await sent()).toBe(3);
    later(1);
    for (let hour = 0; hour < 5; hour += 1) {
      for (let i = 0; i < 5; i += 1) await fail(`/api/matches/${FIRST}`);
      later(HOUR);
    }
    expect(await sent()).toBe(6);
    await fail(`/api/matches/${FIRST}?kind=type`);
    await fail(`/api/matches/${FIRST}?code=23505`);
    await fail('/api/other');
    expect(await sent()).toBe(9);
  });

  it('PLT-006 AC7: a server that crashes and restarts 50 times within an hour sends 3 reports and says how many were held back', async () => {
    const { crash, restart, later, sent, held } = server();
    for (let i = 0; i < 50; i += 1) {
      crash(new TypeError(`boom ${i}`));
      later(MINUTE);
      restart();
    }
    expect(await sent()).toBe(3);
    expect(held()).toEqual([]);
    later(HOUR);
    expect(held()).toMatchObject([{ count: 47 }]);
  });

  it('PLT-006 AC7: a burst within one second is in the held-back number after a crash or a restart', async () => {
    const { fail, crash, restart, later, held } = server();
    for (let i = 0; i < 50; i += 1) await fail('/api/other');
    for (let i = 0; i < 4; i += 1) crash(new TypeError('boom'));
    restart();
    for (let i = 0; i < 20; i += 1) await fail('/api/other');
    later(1000);
    restart();
    later(HOUR);
    expect(held()).toMatchObject([{ count: 47 + 1 + 20 }]);
  });

  it('PLT-006 AC7: a clock set back by hours keeps the count, by more than a day starts a new one', async () => {
    const { fail, sent } = server();
    const start = Date.now();
    for (let i = 0; i < 4; i += 1) await fail('/api/other');
    vi.setSystemTime(start - 5 * HOUR);
    await fail('/api/other');
    expect(await sent()).toBe(3);
    vi.setSystemTime(start - 30 * HOUR);
    await fail('/api/other');
    expect(await sent()).toBe(4);
  });

  it('PLT-006 AC7: an outage of three hours sends 6 reports, as one kind', async () => {
    const { outage, fail, later, sent, held } = server();
    for (let i = 0; i < 180; i += 1) {
      outage(i % 2 ? 'ECONNREFUSED' : '57014');
      later(MINUTE);
    }
    expect(await sent()).toBe(6);
    // Another fault still has its places.
    await fail('/api/other');
    expect(await sent()).toBe(7);
    later(HOUR);
    expect(held().reduce((sum, line) => sum + Number(line.count), 0)).toBe(174);
  });

  it('PLT-006 AC5: after the clock was set back an outage is still reported', async () => {
    const { outage, sent } = server();
    const start = Date.now();
    outage('ECONNREFUSED');
    vi.setSystemTime(start - 30_000);
    outage('ECONNREFUSED');
    expect(await sent()).toBe(1);
    vi.setSystemTime(start - 2 * HOUR);
    outage('ECONNREFUSED');
    expect(await sent()).toBe(2);
  });

  it('PLT-006 AC7: a crash at another place is another kind, and the count is in the file before the report is sent', async () => {
    const { crash, sent, countFile } = server();
    const at = (line: number) => {
      const err = new Error(NAME);
      err.stack = `Error: ${NAME}\n    at run (/app/apps/server/dist/a.js:${line}:1)`;
      return err;
    };
    for (let i = 0; i < 5; i += 1) crash(at(1));
    crash(at(2));
    expect(await sent()).toBe(4);

    const seen: string[] = [];
    const file = newCountFile();
    const reporter = createSentryReporter({
      dsn: DSN,
      logger: silent,
      countFile: file,
      transport: (options) =>
        createTransport(options, async () => {
          seen.push(readFileSync(file, 'utf8'));
          return { statusCode: 200 };
        }),
    })!;
    reporter.reportCrash(at(1), 'uncaughtException');
    await delivered();
    expect(seen.map((text) => (JSON.parse(text) as { sent: unknown[] }).sent.length)).toEqual([1]);

    // Numbers, times and hashes only.
    const text = readFileSync(countFile, 'utf8');
    expect(text).toMatch(/^\{"sent":\[(\[\d+,"[0-9a-f]{16}"\],?)+\],"held":\{"since":\d+,"count":\d+\}\}$/);
  });

  it('PLT-006 AC7: a damaged file is replaced, counts as a day used up and is said once', async () => {
    for (const damaged of ['', '{"sent":[', '{"sent":[["x","y"]],"held":{"since":0,"count":0}}']) {
      const countFile = newCountFile();
      writeFileSync(countFile, damaged);
      const { fail, later, sent, lines, restart } = server(countFile);
      restart();
      const said = () => lines.filter((line) => String(line.msg).startsWith('sentry report count')).map((line) => line.msg);
      await fail('/api/other');
      expect(said()).toEqual(['sentry report count was damaged, nothing is reported for a day']);
      expect(await sent()).toBe(0);
      later(DAY);
      await fail('/api/other');
      expect(await sent()).toBe(1);
      expect(said()).toHaveLength(1);
    }
  });

  it('PLT-006 AC7: with a file that cannot be written nothing is sent and one log line says so', async () => {
    const missing = join(folder, 'made-later');
    const { fail, crash, later, sent, lines, held } = server(join(missing, 'count.json'));
    for (let i = 0; i < 5; i += 1) await fail('/api/other');
    crash(new Error('boom'));
    expect(await sent()).toBe(0);
    expect(lines.filter((line) => String(line.msg).startsWith('sentry report count'))).toMatchObject([
      { level: 'warn', msg: 'sentry report count cannot be written, nothing is reported', code: 'ENOENT' },
    ]);
    // It is writable again: reports start again, and the number holds what was lost.
    mkdirSync(missing);
    await fail('/api/other');
    expect(await sent()).toBe(1);
    later(HOUR);
    expect(held()).toMatchObject([{ count: 6 }]);
  });

  it('PLT-006 AC7: only error events are sent, and no setting turns on tracing, replay, profiling, logs or attachments', async () => {
    const { reporter, bodies } = captured();
    reporter.reportCrash(new Error('boom'), 'uncaughtException');
    await delivered();
    // An envelope is a header line, then a header and a body for each item.
    const types = bodies.flatMap((body) => body.split('\n').filter((_, i) => i % 2 === 1).map((line) => (JSON.parse(line) as { type: string }).type));
    expect(types).toEqual(['event']);
    const source = readFileSync(new URL('./sentry.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/^\s*(traces\w*|enable\w*|profil\w*|replays\w*|beforeSendLog|attachments):/m);
  });
});

describe('#1545 PLT-006 item 3: server reports carry the running version', () => {
  /** A made-up commit SHA with ten digits in a row, which the phone rule of `redact` would mask. */
  const RELEASE = 'abcdef1234567890abcdefabcdefabcdefabcdef';

  async function releasesOf(release?: string) {
    const { reporter, bodies } = captured({ release });
    const app = registerErrorHandlers(
      new Hono().get('/api/fails', () => {
        throw new Error('boom');
      }),
      { report: reporter.report },
    );
    await app.request('/api/fails');
    reporter.reportCrash(new Error('boom'), 'uncaughtException');
    await reporter.flush();
    const events = sentEvents(bodies);
    expect(events).toHaveLength(2);
    return events.map((event) => event.release);
  }

  it('PLT-006 AC3: a failed request and a crash both carry the full commit SHA, unchanged', async () => {
    expect(await releasesOf(RELEASE)).toEqual([RELEASE, RELEASE]);
  });

  it('PLT-006 AC3: without a version, or with one that is not a commit SHA, the report is sent without a release', async () => {
    expect(await releasesOf()).toEqual([undefined, undefined]);
    expect(await releasesOf('latest')).toEqual([undefined, undefined]);
  });
});
