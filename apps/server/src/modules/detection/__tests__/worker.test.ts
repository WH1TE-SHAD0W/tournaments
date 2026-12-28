import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLogger } from '../../../lib/logger.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { getOrCreateTournament } from '../../tournament/service.js';
import { createPace } from '../pace.js';
import { nudgeQueue, queueState } from '../queue.js';
import { createFakeRegister, RegisterError, type PlayerRegister } from '../register.js';
import { playerDetections } from '../schema.js';
import { startDetectionWorker } from '../worker.js';
import { person, register } from './queue.test-util.js';

// Real workers, as on running servers, on one database; short pauses instead of the 6 to 12 seconds.
describe('the worker of the register checks', () => {
  let t: Awaited<ReturnType<typeof createTestDatabase>>;
  const workers: Array<{ stop(): Promise<void> }> = [];
  const lines: string[] = [];
  let running = 0;
  let most = 0;
  let asked: Array<{ server: string; term: string; at: number }> = [];

  beforeEach(async () => {
    t = await createTestDatabase();
    await getOrCreateTournament(t.db);
    lines.length = 0;
    [running, most, asked] = [0, 0, []];
  });
  afterEach(async () => {
    await Promise.all(workers.splice(0).map((w) => w.stop()));
    await t.cleanup();
  });

  /** The first pause is the shortest one and every other the longest. */
  function firstShort() {
    let picked = 0;
    return () => ((picked += 1) === 1 ? 0 : 1);
  }

  function start(server: string, options: { pauseMs?: number; longestMs?: number; answerMs?: number; fail?: () => void; lookEveryMs?: number; requests?: number; startMs?: number } = {}) {
    const { pauseMs = 20, longestMs = pauseMs * 2, answerMs = 10, lookEveryMs = 60_000, requests = 1, startMs = 0 } = options;
    const fake = createFakeRegister([person('Vlček Ján')]);
    const worker = startDetectionWorker({
      db: t.db,
      connectionString: t.connectionString,
      logger: createLogger((line) => lines.push(line)),
      cacheDays: 7,
      timing: { lookEveryMs, tryAgainMs: 50 },
      pace: () => createPace({ now: Date.now, sleep: (ms) => new Promise((done) => setTimeout(done, ms)) }, { minMs: pauseMs, maxMs: longestMs, startMs }, options.longestMs ? firstShort() : undefined),
      register: (hooks): PlayerRegister => ({
        // Like the real one: a search can take several requests, each with its own turn.
        async search(query) {
          for (let i = 0; i < requests; i += 1) {
            await hooks.beforeRequest();
            running += 1;
            most = Math.max(most, running);
            asked.push({ server, term: query.term, at: Date.now() });
            try {
              await new Promise((done) => setTimeout(done, answerMs));
              options.fail?.();
            } finally {
              running -= 1;
              hooks.afterRequest();
            }
          }
          return fake.search(query);
        },
      }),
    });
    workers.push(worker);
    return worker;
  }
  const waiting = async () => (await t.db.select().from(playerDetections).where(eq(playerDetections.state, 'waiting'))).length;
  const until = (check: () => Promise<void> | void) => vi.waitFor(check, { timeout: 8000, interval: 20 });
  /** Ends the connection that holds the worker's lock, in this test's own database only: other files run at the same time. */
  const FREE_LOCK = `SELECT pg_terminate_backend(pid) FROM pg_locks WHERE locktype = 'advisory' AND objid = ${0x7373747a}
    AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`;
  const NAMES = ['Ján Vlček', 'Peter Novák', 'Jozef Hruška', 'Mária Kováčová', 'Lucia Sokolová', 'Martin Tomčík', 'Zuzana Bieliková', 'Katarína Mlynárová'];

  it('DET-003 AC1, DET-005 AC4: with two servers one request runs at a time and nobody is searched twice', async () => {
    start('a');
    start('b');
    for (const name of NAMES) await register(t.db, name);
    await until(async () => expect(await waiting()).toBe(0));
    expect(most).toBe(1);
    expect(asked).toHaveLength(NAMES.length);
    expect(new Set(asked.map((q) => q.term)).size).toBe(NAMES.length);
    expect(new Set(asked.map((q) => q.server)).size).toBe(1);
  });

  it('DET-003 AC9: when the server with the queue stops, another one goes on where it was', async () => {
    const first = start('a', { answerMs: 60 });
    await register(t.db, NAMES[0]!);
    await until(() => expect(asked).toHaveLength(1));
    start('b');
    for (const name of NAMES.slice(1)) await register(t.db, name);
    await until(() => expect(asked.length).toBeGreaterThanOrEqual(3));
    await first.stop();
    await until(async () => expect(await waiting()).toBe(0));
    expect(new Set(asked.map((q) => q.server))).toEqual(new Set(['a', 'b']));
    expect(most).toBe(1);
  });

  it('DET-003 AC9: a lost database connection gives the queue up and the worker comes back by itself', async () => {
    start('a');
    await register(t.db, NAMES[0]!);
    await until(async () => expect(await waiting()).toBe(0));
    await t.pool.query(FREE_LOCK);
    await register(t.db, NAMES[1]!);
    await until(async () => expect(await waiting()).toBe(0));
    expect(asked).toHaveLength(2);
  });

  it('DET-003 AC1: a server that loses the queue between two requests of one search does not send the second', async () => {
    start('a', { requests: 2, pauseMs: 400 });
    await register(t.db, NAMES[0]!);
    await until(() => expect(asked).toHaveLength(1));
    start('b', { requests: 2, pauseMs: 400 });
    await t.pool.query(FREE_LOCK);
    await until(async () => expect(await waiting()).toBe(0));
    expect(most).toBe(1);
    const gaps = asked.slice(1).map((q, i) => q.at - asked[i]!.at);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(395);
    expect(lines.join('')).not.toMatch(/vl[cč]ek/i);
  });

  it('DET-003 AC5: a refusal met while the database was away is known to every server, whichever gets the queue next', async () => {
    const away = 'ALTER TABLE registry_searches RENAME TO away';
    let refusals = 0;
    start('a', {
      answerMs: 300,
      fail: () => {
        refusals += 1;
        throw new RegisterError('REFUSED');
      },
    });
    await register(t.db, NAMES[0]!);
    await until(() => expect(asked).toHaveLength(1));
    // As in reality, the pause of a server that takes over is longer than the time after which the other one tries again.
    start('b', { startMs: 1000 });
    await t.pool.query(away); // the refusal arrives now and cannot be stored
    await until(() => expect(lines.join('')).toContain('detection worker failed'));
    await t.pool.query('ALTER TABLE away RENAME TO registry_searches');
    await until(async () => expect((await queueState(t.db, new Date())).state).toBe('stopped'));
    await new Promise((done) => setTimeout(done, 1500));
    expect(refusals).toBe(1);
    expect(asked).toHaveLength(1);
    expect(await waiting()).toBe(1);
  });

  it('DET-001 AC1: an idle worker is woken by a new player and does not wait for its next look', async () => {
    start('a', { lookEveryMs: 60_000 });
    await new Promise((done) => setTimeout(done, 300)); // it is idle now
    await register(t.db, NAMES[0]!);
    await until(async () => expect(await waiting()).toBe(0));
  });

  it('DET-006 AC10: a nudge wakes the worker, cuts its pause and restarts a stopped queue; a second nudge changes nothing', async () => {
    let refuse = true;
    start('a', {
      pauseMs: 400,
      fail: () => {
        if (refuse) throw new RegisterError('REFUSED');
      },
    });
    await register(t.db, NAMES[0]!);
    await until(() => expect(lines.join('')).toContain('detection queue stopped'));
    refuse = false;
    await register(t.db, NAMES[1]!);
    await new Promise((done) => setTimeout(done, 1000));
    expect(asked).toHaveLength(1);
    await nudgeQueue(t.db);
    await nudgeQueue(t.db);
    await until(async () => expect(await waiting()).toBe(0));
    expect(asked).toHaveLength(3);
    expect(most).toBe(1);
  });

  it('DET-006 AC10: a nudge cuts the pause that is running to the shortest one', async () => {
    start('a', { pauseMs: 100, longestMs: 6000 });
    await register(t.db, NAMES[0]!);
    await until(() => expect(asked).toHaveLength(1));
    await register(t.db, NAMES[1]!);
    await new Promise((done) => setTimeout(done, 700));
    expect(asked).toHaveLength(1); // without a nudge the pause is 6 seconds
    await nudgeQueue(t.db);
    await until(() => expect(asked).toHaveLength(2));
    expect(asked[1]!.at - asked[0]!.at).toBeLessThan(3000);
  });

  it('DET-009 AC7: a failure of the database is logged by its code only, and the worker goes on', async () => {
    await register(t.db, NAMES[0]!);
    await t.pool.query('ALTER TABLE registry_searches RENAME TO away');
    start('a');
    await until(() => expect(lines.join('')).toContain('detection worker failed'));
    expect(lines.join('')).toContain('42P01');
    expect(lines.join('')).not.toMatch(/vl[cč]ek/i);
    await t.pool.query('ALTER TABLE away RENAME TO registry_searches');
    await until(async () => expect(await waiting()).toBe(0));
  });

  it('DET-001 AC6: the server starts the worker with the pause of its register and stops it at shutdown', () => {
    const index = readFileSync(resolve(fileURLToPath(new URL('../../../index.ts', import.meta.url))), 'utf8');
    expect(index).toMatch(/usesRealRegister\(detectionEnv\) \? SSTZ_PAUSE : FAKE_PAUSE/);
    expect(index).toMatch(/^const detectionWorker = startDetectionWorker\(\{$/m);
    expect(index).toMatch(/void detectionWorker\.stop\(\);/);
  });
});
