import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLogger } from '../../../lib/logger.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { getOrCreateTournament } from '../../tournament/service.js';
import { createPace } from '../pace.js';
import { nudgeQueue } from '../queue.js';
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
  let asked: Array<{ server: string; term: string }> = [];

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

  function start(server: string, options: { pauseMs?: number; answerMs?: number; fail?: () => void; lookEveryMs?: number } = {}) {
    const { pauseMs = 20, answerMs = 10, lookEveryMs = 60_000 } = options;
    const fake = createFakeRegister([person('Vlček Ján')]);
    const worker = startDetectionWorker({
      db: t.db,
      connectionString: t.connectionString,
      logger: createLogger((line) => lines.push(line)),
      cacheDays: 7,
      timing: { lookEveryMs, tryAgainMs: 50 },
      pace: () => createPace({ now: Date.now, sleep: (ms) => new Promise((done) => setTimeout(done, ms)) }, { minMs: pauseMs, maxMs: pauseMs * 2 }),
      register: (pace): PlayerRegister => ({
        async search(query) {
          await pace.beforeRequest();
          running += 1;
          most = Math.max(most, running);
          asked.push({ server, term: query.term });
          try {
            await new Promise((done) => setTimeout(done, answerMs));
            options.fail?.();
            return await fake.search(query);
          } finally {
            running -= 1;
            pace.afterRequest();
          }
        },
      }),
    });
    workers.push(worker);
    return worker;
  }
  const waiting = async () => (await t.db.select().from(playerDetections).where(eq(playerDetections.state, 'waiting'))).length;
  const until = (check: () => Promise<void> | void) => vi.waitFor(check, { timeout: 8000, interval: 20 });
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
    await t.pool.query(`SELECT pg_terminate_backend(pid) FROM pg_locks WHERE locktype = 'advisory' AND pid <> pg_backend_pid()`);
    await register(t.db, NAMES[1]!);
    await until(async () => expect(await waiting()).toBe(0));
    expect(asked).toHaveLength(2);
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
