import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import { z } from 'zod';
import { createTransport, type ErrorEvent } from '@sentry/core';
import { createTestDatabase, type TestDatabase } from './test-db.js';
import { ERROR_CODES, registerErrorHandlers } from './errors.js';
import { createLogReporter, createLogger } from './logger.js';
import { combineReporters, createSentryReporter, dropBreadcrumb, scrubPath, scrubServerEvent } from './sentry.js';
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

/** A Sentry reporter whose transport keeps every envelope body. */
function captured(now?: () => number, release?: string) {
  const bodies: string[] = [];
  const reporter = createSentryReporter({
    dsn: DSN,
    environment: 'test',
    now,
    release,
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
    expect(createSentryReporter({})).toBeNull();
    expect(createSentryReporter({ dsn: null })).toBeNull();
    expect(createSentryReporter({ dsn: '   ' })).toBeNull();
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

describe('PLT-006 AC1: one repeating server failure cannot use up the Sentry quota (#1541)', () => {
  const FIRST = '1b4e28ba-2fa1-4d3b-8e5a-6c1f0d9a7b32';
  const SECOND = '9c858901-8a57-4791-81fe-4c455b099bc9';

  function failingApp() {
    let at = 0;
    const lines: string[] = [];
    const { reporter, bodies } = captured(() => at);
    const app = registerErrorHandlers(
      new Hono()
        .get('/api/matches/:id', (c) => {
          if (c.req.query('kind') === 'type') throw new TypeError('boom');
          throw Object.assign(new Error('boom'), c.req.query('code') ? { code: c.req.query('code') } : {});
        })
        .get('/api/public/tournaments/:id', () => {
          throw new Error('boom');
        })
        .get('/api/other', () => {
          throw new Error('boom');
        }),
      { report: combineReporters(createLogReporter(createLogger((line) => lines.push(line))), reporter.report) },
    );
    const sent = async () => {
      await reporter.flush();
      return sentEvents(bodies).length;
    };
    return {
      lines,
      sent,
      call: (path: string) => app.request(path),
      later: (ms: number) => {
        at += ms;
      },
    };
  }

  it('PLT-006 AC1: 100 equal failures in a minute send 5 reports and write 100 log lines', async () => {
    const { call, later, sent, lines } = failingApp();
    for (let i = 0; i < 100; i += 1) {
      // Another record's id is the same failure.
      expect((await call(`/api/matches/${i % 2 ? FIRST : SECOND}`)).status).toBe(500);
      later(500);
    }
    expect(await sent()).toBe(5);
    expect(lines).toHaveLength(100);
  });

  it('PLT-006 AC1: a different id in the same route is the same failure, whatever its form', async () => {
    const { call, sent, lines } = failingApp();
    for (let i = 0; i < 30; i += 1) await call(`/api/public/tournaments/abc${i}%00`);
    expect(await sent()).toBe(5);
    expect(lines).toHaveLength(30);
  });

  it('PLT-006 AC1: another class, code or path has its own limit, and a new minute starts again', async () => {
    const { call, later, sent } = failingApp();
    for (let i = 0; i < 6; i += 1) await call(`/api/matches/${FIRST}`);
    expect(await sent()).toBe(5);
    await call(`/api/matches/${FIRST}?kind=type`);
    await call(`/api/matches/${FIRST}?code=23505`);
    await call('/api/other');
    expect(await sent()).toBe(8);
    later(59_999);
    await call(`/api/matches/${FIRST}`);
    expect(await sent()).toBe(8);
    later(1);
    await call(`/api/matches/${FIRST}`);
    expect(await sent()).toBe(9);
  });
});

describe('#1545 PLT-006 item 3: server reports carry the running version', () => {
  /** A made-up commit SHA with ten digits in a row, which the phone rule of `redact` would mask. */
  const RELEASE = 'abcdef1234567890abcdefabcdefabcdefabcdef';

  async function releasesOf(release?: string) {
    const { reporter, bodies } = captured(undefined, release);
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
