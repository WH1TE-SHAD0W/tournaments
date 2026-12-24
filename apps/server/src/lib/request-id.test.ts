import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { Hono } from 'hono';
import { createTransport } from '@sentry/core';
import { createApp } from '../app.js';
import { createTestDatabase, type TestDatabase } from './test-db.js';
import { installCrashHandlers } from './crash.js';
import { ownPosition } from './error-info.js';
import { registerErrorHandlers } from './errors.js';
import { createLogger, createLogReporter, requestLogger } from './logger.js';
import { createPool } from './db.js';
import { currentRequestId, withRequestId } from './request-id.js';
import { combineReporters, createSentryReporter, scrubServerEvent } from './sentry.js';
import { verifyTurnstileToken } from '../modules/registration/turnstile.js';

const folder = mkdtempSync(join(tmpdir(), 'request-id-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

/** #1540, PLT-006 item 1, PRV-005 item 3: one id ties together the log lines, the report and the answer of a request. */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// Digits only in its first groups: the phone number rule must not garble it.
const SENT = '12345678-1234-4234-8234-123456789012';
// Synthetic (docs/05-slovak.md).
const NAME = 'Mária Kováčová';

type Line = Record<string, unknown>;

/** A logger, and what it wrote. */
function recorder() {
  const raw: string[] = [];
  return { logger: createLogger((line) => raw.push(line)), raw, lines: () => raw.map((line) => JSON.parse(line) as Line) };
}

/** A Sentry reporter on a test transport, and the tags of the events it sent. */
function sentry() {
  const bodies: string[] = [];
  const reporter = createSentryReporter({
    dsn: 'https://testkey@o0.ingest.example.test/42',
    logger: createLogger(() => {}),
    countFile: join(mkdtempSync(join(folder, 'count-')), 'count.json'),
    transport: (options) =>
      createTransport(options, async (request) => {
        bodies.push(typeof request.body === 'string' ? request.body : new TextDecoder().decode(request.body));
        return { statusCode: 200 };
      }),
  })!;
  const tags = async () => {
    await reporter.flush();
    return bodies.flatMap((body) =>
      body
        .split('\n')
        .map((line) => JSON.parse(line) as { exception?: unknown; tags?: Record<string, string> })
        .filter((item) => item.exception)
        .map((item) => item.tags ?? {}),
    );
  };
  return { reporter, bodies, tags };
}

describe('#1540 PLT-006: one id per request', () => {
  let failing: TestDatabase;
  beforeAll(async () => {
    // Without the migrations every query fails with "relation does not exist".
    failing = await createTestDatabase({ migrate: false });
  });
  afterAll(async () => {
    await failing?.cleanup();
  });

  function failingApp() {
    const log = recorder();
    const reports = sentry();
    const app = createApp({
      db: failing.db,
      staticDir: '__nonexistent_static_dir__',
      logger: log.logger,
      reportError: combineReporters(createLogReporter(log.logger), reports.reporter.report),
    });
    return { app, log, reports };
  }

  it('PLT-006 AC1: for one failing request the request line, the error line, the Sentry tag and the answer header hold the same id', async () => {
    const { app, log, reports } = failingApp();
    const res = await app.request('/api/register', { headers: { 'x-request-id': SENT } });

    expect(res.status).toBe(500);
    expect(res.headers.get('x-request-id')).toBe(SENT);
    const lines = log.lines();
    expect(lines.map((line) => [line.msg, line.status, line.requestId])).toEqual([
      ['unexpected error', undefined, SENT],
      [undefined, 500, SENT],
    ]);
    expect((await reports.tags()).map((tags) => tags.request_id)).toEqual([SENT]);
  });

  it('PLT-006 AC1, PRV-005 AC3: an incoming id that is not a UUID is never logged, reported or answered; a new one is used everywhere', async () => {
    const notUuids = [
      encodeURIComponent(NAME),
      'maria.kovacova@example.test',
      SENT.replaceAll('-', ''),
      `${SENT}x`,
      `x ${SENT}`,
      `{${SENT}}`,
    ];
    for (const sent of notUuids) {
      const { app, log, reports } = failingApp();
      const res = await app.request('/api/register', { headers: { 'x-request-id': sent } });

      const id = res.headers.get('x-request-id')!;
      expect(id, sent).toMatch(UUID);
      expect(id).not.toBe(SENT);
      expect(log.lines().map((line) => line.requestId)).toEqual([id, id]);
      expect((await reports.tags()).map((tags) => tags.request_id)).toEqual([id]);
      expect(log.raw.join()).not.toContain(sent);
      expect(reports.bodies.join()).not.toContain(sent);
    }
  });

  it('PLT-006 AC1: a request without an id gets a new one, also when it was answered well and wrote no line', async () => {
    const { app, log } = failingApp();
    const first = (await app.request('/api/config')).headers.get('x-request-id');
    const second = (await app.request('/api/config')).headers.get('x-request-id');
    expect(first).toMatch(UUID);
    expect(second).toMatch(UUID);
    expect(first).not.toBe(second);
    expect(log.raw).toEqual([]);
  });

  it('PLT-006 AC1: the error line names the place in our own code', async () => {
    const { app, log } = failingApp();
    await app.request('/api/register');
    expect(log.lines()[0]).toMatchObject({ msg: 'unexpected error', at: expect.stringMatching(/\/apps\/server\/src\/.+\.ts:\d+:\d+$/) });

    const at = (...frames: string[]) => Object.assign(new Error(NAME), { stack: [`Error: ${NAME}`, ...frames].join('\n') });
    const packages = ['    at query (/app/node_modules/pg/lib/client.js:1:2)', '    at node:internal/process/task_queues:105:5'];
    expect(ownPosition(at(...packages, '    at async load (file:///app/dist/service.js:7:3)'))).toBe('/app/dist/service.js:7:3');
    expect(ownPosition(at(...packages))).toBeUndefined();
    expect(ownPosition(Object.assign(at(...packages), { cause: at('    at save (/app/dist/save.js:4:9)') }))).toBe('/app/dist/save.js:4:9');
    // Where the image keeps our own rules package.
    const rules = '/app/apps/server/node_modules/@tournaments/rules/bracket.js:3:1';
    expect(ownPosition(at(...packages, `    at draw (${rules})`))).toBe(rules);
    expect(ownPosition(NAME)).toBeUndefined();
  });
});

describe("#1582 PLT-006: Cloudflare's Ray ID", () => {
  // Ten digits in a row, which the phone number rule would garble.
  const RAY = '8f12345678901abc';

  /** An app that writes a line of its own and then fails, as a query, an outage or a crash behind a request does. */
  async function failWith(ray: string | undefined, error: unknown = new TypeError('x')) {
    const log = recorder();
    const reports = sentry();
    const app = registerErrorHandlers(new Hono().use('*', requestLogger(log.logger)), {
      logger: log.logger,
      report: combineReporters(createLogReporter(log.logger), reports.reporter.report),
      reportOutage: reports.reporter.reportOutage,
    });
    app.post('/x', () => {
      log.logger.warn('module line');
      throw error;
    });
    const res = await app.request('/x', { method: 'POST', headers: { 'x-request-id': SENT, ...(ray === undefined ? {} : { 'cf-ray': ray }) } });
    return { res, log, reports, tags: await reports.tags() };
  }

  it('PLT-006 AC6: the Ray ID is on every log line about the request and in the report, beside the request id, unchanged with ten digits in a row', async () => {
    for (const ray of [RAY, `${RAY}-VIE`]) {
      const { log, tags } = await failWith(ray);
      expect(log.lines().map((line) => [line.msg ?? 'request', line.requestId, line.rayId])).toEqual([
        ['module line', SENT, ray],
        ['unexpected error', SENT, ray],
        ['request', SENT, ray],
      ]);
      expect(tags.map((tag) => [tag.request_id, tag.ray_id])).toEqual([[SENT, ray]]);
    }
  });

  it('PLT-006 AC6: the report of a database outage and of a crash holds the Ray ID too', async () => {
    const outage = await failWith(RAY, Object.assign(new Error('down'), { code: '57P01' }));
    expect(outage.res.status).toBe(503);
    expect(outage.log.lines().map((line) => line.rayId)).toEqual([RAY, RAY, RAY]);
    expect(outage.tags.map((tag) => tag.ray_id)).toEqual([RAY]);

    const { reporter, tags } = sentry();
    withRequestId(SENT, () => reporter.reportCrash(new Error('x'), 'unhandledRejection'), RAY);
    expect((await tags()).map((tag) => [tag.request_id, tag.ray_id])).toEqual([[SENT, RAY]]);
  });

  it('PLT-006 AC6, PRV-005 AC3: a malformed Ray ID is in no log line, report or answer', async () => {
    const malformed = [
      encodeURIComponent(NAME),
      'maria.kovacova@example.test',
      RAY.slice(1),
      `${RAY}0`,
      `${RAY.slice(1)}g`,
      `${RAY}-`,
      `${RAY}-VI`,
      `${RAY}-VIEN`,
      `${RAY}-V1E`,
      `${RAY}VIE`,
      `${RAY} ${RAY}`,
      `${RAY}-VIE, ${RAY}-PRG`,
    ];
    for (const sent of malformed) {
      const { res, log, reports, tags } = await failWith(sent);
      expect(log.lines(), sent).toHaveLength(3);
      expect(tags, sent).toHaveLength(1);
      const everything = [...log.raw, ...reports.bodies, JSON.stringify([...res.headers]), await res.text()].join();
      expect(everything, sent).toContain(SENT);
      expect(everything).not.toContain(sent);
      expect(everything, sent).not.toMatch(/ray/i);
    }
  });

  it('PLT-006 AC6: a request without the header, and a line outside a request, have no Ray ID', async () => {
    const { log, tags } = await failWith(undefined);
    expect(log.lines()).toHaveLength(3);
    for (const line of log.lines()) expect(line).not.toHaveProperty('rayId');
    expect(tags[0]).not.toHaveProperty('ray_id');

    const after = await failWith(RAY);
    after.log.logger.info('outside a request');
    expect(after.log.lines().at(-1)).not.toHaveProperty('rayId');
  });

  it('PLT-006 AC6: the filter keeps only a Ray ID in the tag, whoever set it', () => {
    const scrubbed = (ray_id: string) => scrubServerEvent({ type: undefined, tags: { ray_id } }).tags;
    expect(scrubbed(`${RAY}-VIE`)).toEqual({ ray_id: `${RAY}-VIE` });
    expect(scrubbed(NAME)).toEqual({});
  });
});

describe('#1540 PLT-006: every log line about a request', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('PLT-006 AC1: the line of a failed Turnstile check carries the id of its request', async () => {
    vi.stubEnv('TURNSTILE_SECRET_KEY', 'test-secret-not-real');
    vi.stubGlobal('fetch', async () => new Response(null, { status: 500 }));
    const log = recorder();
    const app = new Hono().use('*', requestLogger(log.logger));
    app.post('/x', async (c) => c.json({ ok: await verifyTurnstileToken('test-token-not-real', undefined, log.logger) }, 403));
    const res = await app.request('/x', { method: 'POST' });
    const id = res.headers.get('x-request-id');
    expect(id).toMatch(UUID);
    expect(log.lines().map((line) => [line.code ?? 'request', line.requestId])).toEqual([
      ['turnstile_bad_status', id],
      ['request', id],
    ]);
  });

  it('PLT-006 AC1: the line of a database that is away (503) carries the id of its request', async () => {
    const log = recorder();
    const app = registerErrorHandlers(new Hono().use('*', requestLogger(log.logger)), { logger: log.logger });
    app.post('/x', () => {
      throw Object.assign(new Error('down'), { code: '57P01' });
    });
    const res = await app.request('/x', { method: 'POST', headers: { 'x-request-id': SENT } });
    expect(res.status).toBe(503);
    expect(res.headers.get('x-request-id')).toBe(SENT);
    expect(log.lines().map((line) => [line.msg ?? 'request', line.requestId])).toEqual([
      ['database not available for a request', SENT],
      ['request', SENT],
    ]);
  });

  it('PLT-006 AC1: a module logs with the id without being given it, and requests at the same moment keep their own', async () => {
    const log = recorder();
    const app = new Hono().use('*', requestLogger(log.logger));
    let release!: () => void;
    const bothIn = new Promise<void>((resolve) => (release = resolve));
    let waiting = 0;
    app.post('/:n', async (c) => {
      waiting += 1;
      if (waiting === 2) release();
      await bothIn;
      log.logger.warn('module line', { n: c.req.param('n') });
      return c.body(null, 204);
    });
    const ids = await Promise.all(['1', '2'].map(async (n) => (await app.request(`/${n}`, { method: 'POST' })).headers.get('x-request-id')));

    const lines = log.lines();
    expect(lines).toHaveLength(4);
    for (const [i, n] of ['1', '2'].entries()) {
      expect(lines.find((line) => line.n === n)?.requestId).toBe(ids[i]);
      expect(lines.find((line) => line.path === `/${n}`)?.requestId).toBe(ids[i]);
    }
    expect(ids[0]).not.toBe(ids[1]);

    log.logger.info('outside a request');
    expect(log.lines().at(-1)).not.toHaveProperty('requestId');
  });

  it('PLT-006 AC1: a crash carries the id of the request whose promise failed, and none for an exception, which may come from another request', () => {
    vi.useFakeTimers();
    try {
      const ids = (['unhandledRejection', 'uncaughtException'] as const).map((origin) => {
        const log = recorder();
        const target = Object.assign(new EventEmitter(), { exitCode: undefined }) as unknown as NodeJS.Process;
        const reported: unknown[] = [];
        installCrashHandlers({
          logger: log.logger,
          sentry: { reportCrash: () => reported.push(currentRequestId()), flush: async () => true },
          target,
          exit: () => {},
        });
        withRequestId(SENT, () => target.emit(origin as 'uncaughtException', new Error('x')));
        return [origin, log.lines()[0]?.requestId, reported[0]];
      });
      expect(ids).toEqual([
        ['unhandledRejection', SENT, SENT],
        ['uncaughtException', undefined, undefined],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('PLT-006 AC1: what a pooled connection says later is not logged under the request that opened it', async () => {
    const log = recorder();
    const pool = createPool(process.env.DATABASE_URL ?? 'postgres://tournaments:tournaments@localhost:5432/tournaments', log.logger);
    try {
      await withRequestId(SENT, async () => {
        const client = await pool.connect();
        client.emit('error', Object.assign(new Error('cut'), { code: '57P01' }));
        pool.emit('error', Object.assign(new Error('cut'), { code: '57P01' }), client);
        client.release(true);
      });
      expect(log.lines().map((line) => [line.msg, line.requestId])).toEqual([
        ['database client connection error', undefined],
        ['database pool connection error', undefined],
      ]);
    } finally {
      await pool.end();
    }
  });
});
