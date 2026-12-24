import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { afterSave, deleteDiplomaFiles } from '../modules/exports/diploma-templates/template-service.js';
import { DiplomaAnalysisUnavailableError } from '../modules/exports/diploma-templates/analyzer.js';
import { createGeminiAnalyzer, type GeminiModels } from '../modules/exports/diploma-templates/gemini-analyzer.js';
import { createIdempotencyMiddleware } from '../modules/idempotency/service.js';
import { attachLiveHub, createLiveHub } from '../modules/live/hub.js';
import { createLiveListener } from '../modules/live/listener.js';
import { verifyTurnstileToken } from '../modules/registration/turnstile.js';
import { deleteSponsorFiles, removeUnusedLogo, storeLogo, createSponsor } from '../modules/sponsors/service.js';
import { createTournamentRoutes } from '../modules/tournament/routes.js';
import { tournaments } from '../modules/tournament/schema.js';
import { BlobStoreError, createMemoryBlobStore, type BlobStore } from './blob-store.js';
import { createLogger } from './logger.js';
import { createTestDatabase } from './test-db.js';

/** #1542, PLT-006 item 1 and PRV-005 item 3: failures that were silent write one JSON line with a fixed message and a code. */

// Synthetic data (docs/05-slovak.md): none of it may reach a line.
const NAME = 'Donat Kováč';
const SECRET = 'secret-value-that-must-not-be-logged';

type TestDb = Awaited<ReturnType<typeof createTestDatabase>>;
let database: TestDb;
beforeAll(async () => {
  database = await createTestDatabase();
});
afterAll(async () => {
  await database?.cleanup();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function capture() {
  const lines: string[] = [];
  const logger = createLogger((line) => lines.push(line));
  /** The lines without their time, and proof that none holds a value. */
  const read = () => {
    const text = lines.join('\n');
    for (const value of [NAME, 'Kováč', SECRET]) expect(text).not.toContain(value);
    return lines.map((line) => {
      const { ts: _ts, ...rest } = JSON.parse(line) as Record<string, unknown>;
      return rest;
    });
  };
  return { logger, lines, read };
}

describe('#1542 PLT-006 AC1: Turnstile', () => {
  const check = async (answer: () => Promise<Response>) => {
    vi.stubEnv('TURNSTILE_SECRET_KEY', SECRET);
    vi.stubGlobal('fetch', answer);
    const log = capture();
    expect(await verifyTurnstileToken(`token-${SECRET}`, '203.0.113.7', log.logger)).toBe(false);
    return log.read();
  };
  const json = (body: unknown) => () => Promise.resolve(new Response(JSON.stringify(body)));

  it('PLT-006 AC1: an outage is a warning: Cloudflare not reachable, or an answer that is not 200', async () => {
    const refused = () => Promise.reject(Object.assign(new Error(`connect ${SECRET}`), { code: 'ECONNREFUSED' }));
    expect(await check(refused)).toEqual([
      { level: 'warn', msg: 'turnstile check failed', code: 'turnstile_unreachable', reason: 'ECONNREFUSED' },
    ]);
    expect(await check(() => Promise.resolve(new Response('down', { status: 502 })))).toEqual([
      { level: 'warn', msg: 'turnstile check failed', code: 'turnstile_bad_status', status: 502 },
    ]);
    expect(await check(json({ success: false, 'error-codes': ['invalid-input-secret'] }))).toEqual([
      { level: 'warn', msg: 'turnstile check failed', code: 'turnstile_broken' },
    ]);
  });

  it('REG-002 AC3: a Cloudflare that does not answer is given up after 5 seconds: a failed check, logged as an outage', async () => {
    // The real 5-second signal would make the test slow: the same signal, shortened.
    const real = AbortSignal.timeout.bind(AbortSignal);
    const waits: number[] = [];
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      waits.push(ms);
      return real(20);
    });
    vi.stubEnv('TURNSTILE_SECRET_KEY', SECRET);
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason))),
    );
    const log = capture();
    expect(await verifyTurnstileToken(`token-${SECRET}`, undefined, log.logger)).toBe(false);
    expect(waits).toEqual([5000]);
    expect(log.read()).toEqual([{ level: 'warn', msg: 'turnstile check failed', code: 'turnstile_timeout' }]);
  });

  it('PLT-006 AC1: a refused token has its own code and is not a warning', async () => {
    expect(await check(json({ success: false, 'error-codes': ['invalid-input-response'] }))).toEqual([
      { level: 'info', msg: 'turnstile refused a token', code: 'turnstile_refused' },
    ]);
  });
});

describe('#1542 PRV-005 AC3: a stored reply that cannot be saved', () => {
  it('PRV-005 AC3: after a successful change the failure writes one line with the database code, without the reply', async () => {
    const own = await createTestDatabase();
    try {
      const log = capture();
      const app = new Hono().post('/change', createIdempotencyMiddleware(own.db, { logger: log.logger }), async (c) => {
        // From now on the claim cannot be turned into a stored reply.
        await own.db.execute(sql`alter table idempotency_requests add constraint no_reply check (status = 0) not valid`);
        return c.json({ name: NAME }, 201);
      });
      const res = await app.request('/change', { method: 'POST', headers: { 'x-request-id': `req-${SECRET}` } });
      expect(res.status).toBe(201);
      expect(log.read()).toEqual([{ level: 'warn', msg: 'idempotency reply not saved', code: '23514', status: 201 }]);
    } finally {
      await own.cleanup();
    }
  });
});

describe('#1542 PLT-006 AC1: sponsor file storage', () => {
  const broken = (error: Error): BlobStore => ({
    ...createMemoryBlobStore(),
    put: () => Promise.reject(error),
    delete: () => Promise.reject(error),
    deletePrefix: () => Promise.reject(error),
  });
  const store = broken(new BlobStoreError('BLOB_STORE_FAILED'));
  const KEY = `sponsors/${SECRET}.png`;

  it('PLT-006 AC1: a logo that is not stored, not removed, or a tournament’s files that stay, each write one line', async () => {
    const id = 'silent0001';
    await database.db.insert(tournaments).values({ id, name: 'Slovenský pohár 2026', date: '2026-12-29', venue: 'Bratislava', status: 'Draft', refereePinHash: 'dummyhash' });
    const sponsor = await createSponsor(database.db, { tournamentId: id, who: 'test' }, { name: 'Pekáreň', category: 'other', publicText: null, websiteUrl: null, cateringItem: null, thankYouText: null });
    const log = capture();

    const logo = { bytes: new Uint8Array([1]), contentType: 'image/png', sha256: 'a'.repeat(64) } as Parameters<typeof storeLogo>[5];
    await expect(
      database.db.transaction((tx) => storeLogo(tx as unknown as typeof database.db, store, id, sponsor.id, KEY, logo, log.logger)),
    ).rejects.toMatchObject({ status: 503 });
    await removeUnusedLogo(database.db, store, id, sponsor.id, KEY, log.logger);
    await deleteSponsorFiles(broken(new Error(`lost ${SECRET}`)), id, log.logger);

    expect(log.read()).toEqual([
      { level: 'warn', msg: 'sponsor logo not stored', code: 'BLOB_STORE_FAILED' },
      { level: 'warn', msg: 'sponsor logo not removed', code: 'BLOB_STORE_FAILED' },
      { level: 'warn', msg: 'sponsor files not deleted', code: 'Error' },
    ]);
  });

  it('PLT-006 AC1: diploma files that are not deleted write one line, without a key', async () => {
    const log = capture();
    await deleteDiplomaFiles(store, 'silent0001', log.logger);
    await deleteDiplomaFiles(broken(new Error(`lost diplomas/${SECRET}.png`)), 'silent0001', log.logger);
    expect(log.read()).toEqual([
      { level: 'warn', msg: 'diploma files not deleted', code: 'BLOB_STORE_FAILED' },
      { level: 'warn', msg: 'diploma files not deleted', code: 'Error' },
    ]);
  });

  it('PLT-006 AC1: replaced diploma files that are not deleted write the same line once, however many', async () => {
    const log = capture();
    await afterSave(database.db, 'silent0001', { store, analyzer: null }, [`diplomas/${SECRET}-1.png`, `diplomas/${SECRET}-2.png`, `diplomas/${SECRET}-3.png`], log.logger);
    expect(log.read()).toEqual([{ level: 'warn', msg: 'diploma files not deleted', code: 'BLOB_STORE_FAILED' }]);
  });
});

describe('#1542 PLT-006 AC1: the diploma analysis', () => {
  const analyze = async (generateContent: () => Promise<{ text?: string }>) => {
    const log = capture();
    const analyzer = createGeminiAnalyzer({ model: 'test-model', models: { generateContent } as unknown as GeminiModels, logger: log.logger });
    const result = await analyzer.analyze({ png: new Uint8Array([1]) } as never, new AbortController().signal).catch((e: unknown) => e);
    return { result, lines: log.read() };
  };

  it('PLT-006 AC1: a failed call writes its HTTP status or error class, never the SDK message', async () => {
    const quota = await analyze(() => Promise.reject(Object.assign(new Error(`key ${SECRET}`), { status: 429 })));
    expect(quota.result).toBeInstanceOf(DiplomaAnalysisUnavailableError);
    expect(quota.lines).toEqual([{ level: 'warn', msg: 'diploma analysis failed', code: 'http_429' }]);
    const other = await analyze(() => Promise.reject(new TypeError(`fetch ${SECRET}`)));
    expect(other.lines).toEqual([{ level: 'warn', msg: 'diploma analysis failed', code: 'TypeError' }]);
  });

  it('PLT-006 AC1: an answer that is empty or not JSON writes one line', async () => {
    expect((await analyze(() => Promise.resolve({}))).lines).toEqual([{ level: 'warn', msg: 'diploma analysis failed', code: 'empty_answer' }]);
    expect((await analyze(() => Promise.resolve({ text: NAME }))).lines).toEqual([{ level: 'warn', msg: 'diploma analysis failed', code: 'answer_not_json' }]);
  });
});

describe('#1542 PLT-006 AC1: the live connection', () => {
  async function waitFor(done: () => boolean) {
    await vi.waitFor(() => expect(done()).toBe(true), { timeout: 5000, interval: 10 });
  }

  it('PLT-006 AC1: the listener logs once when it reconnects, and not on its first connection', async () => {
    const log = capture();
    const listener = createLiveListener({ connectionString: database.connectionString, baseDelayMs: 10, maxDelayMs: 40, logger: log.logger });
    const reconnected = () => log.lines.filter((line) => line.includes('live listener reconnected'));
    try {
      await listener.start();
      listener.subscribeChannel('silent_failures', () => {});
      await listener.settled();
      expect(reconnected()).toHaveLength(0);
      await database.pool.query(
        `select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and query like 'LISTEN%'`,
      );
      await waitFor(() => reconnected().length > 0 && listener.getState().status === 'connected');
      expect(reconnected()).toHaveLength(1);
      expect(JSON.parse(reconnected()[0]!)).toMatchObject({ level: 'info', code: 'reconnected' });
    } finally {
      await listener.stop();
    }
  });

  it('PLT-006 AC1: the hub logs how many sockets are open, only while there is one', async () => {
    const log = capture();
    const listener = createLiveListener({ connectionString: database.connectionString, logger: log.logger });
    await listener.start();
    const hub = createLiveHub({ listener, logger: log.logger, tableIds: () => Promise.resolve([]), limits: { socketCountLogIntervalMs: 20 } });
    const server = serve({ fetch: new Hono().fetch, port: 0, hostname: '127.0.0.1' }) as Server;
    attachLiveHub(server, hub);
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    const counts = () => log.lines.filter((line) => line.includes('live hub open sockets'));
    try {
      await new Promise((resolve) => setTimeout(resolve, 80));
      expect(counts()).toHaveLength(0);
      const socket = new WebSocket(`ws://127.0.0.1:${(server.address() as AddressInfo).port}/ws`);
      await new Promise<void>((resolve) => socket.addEventListener('open', () => resolve()));
      await waitFor(() => counts().length > 0);
      expect(JSON.parse(counts()[0]!)).toMatchObject({ level: 'info', connections: 1 });
      socket.close();
      await waitFor(() => hub.stats().connections === 0);
      const after = counts().length;
      await new Promise((resolve) => setTimeout(resolve, 80));
      expect(counts()).toHaveLength(after);
    } finally {
      await hub.close();
      await listener.stop();
      server.close();
    }
  });
});

describe('#1542 PLT-006 AC1: routers with their own error handler report too', () => {
  it('PLT-006 AC1: an unexpected error in the buffet router reaches the app’s reporter once', async () => {
    const empty = await createTestDatabase({ migrate: false });
    try {
      const reported: string[] = [];
      const app = createApp({ db: empty.db, reportError: (_err, c) => void reported.push(c.req.path) });
      const res = await app.request('/api/buffet/t/abcdefghij/session');
      expect(res.status).toBe(500);
      expect(reported).toEqual(['/api/buffet/t/abcdefghij/session']);
    } finally {
      await empty.cleanup();
    }
  });
  it('PLT-006 AC1: so does one in the tournament router', async () => {
    const empty = await createTestDatabase({ migrate: false });
    try {
      const reported: string[] = [];
      const app = new Hono().route('/api/tournament', createTournamentRoutes(empty.db, { report: (_err, c) => void reported.push(c.req.path) }));
      expect((await app.request('/api/tournament')).status).toBe(500);
      expect(reported).toEqual(['/api/tournament']);
    } finally {
      await empty.cleanup();
    }
  });
});

describe('#1542 PLT-006 AC1: start and stop lines', () => {
  const freePort = () =>
    new Promise<number>((resolve) => {
      const probe = createServer().listen(0, () => {
        const { port } = probe.address() as AddressInfo;
        probe.close(() => resolve(port));
      });
    });

  it('PLT-006 AC1: index.ts writes its start and stop lines as JSON', async () => {
    const isBuiltJs = import.meta.url.endsWith('.js');
    const index = fileURLToPath(new URL(`../index${isBuiltJs ? '.js' : '.ts'}`, import.meta.url));
    const port = await freePort();
    const child = spawn(process.execPath, [...(isBuiltJs ? [] : ['--import', 'tsx']), index], {
      env: { ...process.env, NODE_ENV: 'development', PORT: String(port), DATABASE_URL: database.connectionString, SENTRY_DSN: '' },
    });
    let out = '';
    let stopped = false;
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString();
      if (!stopped && out.includes('"server listening"')) {
        stopped = true;
        child.kill('SIGTERM');
      }
    });
    const code = await new Promise<number | null>((done) => child.on('close', done));
    expect(code).toBe(0);
    const lines = out.split('\n').filter((line) => line.includes('server listening') || line.includes('shutting down'));
    expect(lines.map((line) => JSON.parse(line) as Record<string, unknown>)).toMatchObject([
      { level: 'info', msg: 'server listening', port },
      { level: 'info', msg: 'server shutting down', signal: 'SIGTERM' },
    ]);
  }, 30_000);
});
