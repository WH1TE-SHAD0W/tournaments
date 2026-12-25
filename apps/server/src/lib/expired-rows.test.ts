import { readFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { removeExpiredRows, startExpiredRowCleanup } from './expired-rows.js';
import { createLogger } from './logger.js';
import { createTestDatabase } from './test-db.js';
import { session, user, verification } from '../modules/auth/schema.js';
import { rateLimits } from '../modules/rate-limit/schema.js';
import { DELETED_TOKEN_HASH, players } from '../modules/registration/schema.js';
import { getOrCreateTournament } from '../modules/tournament/service.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

describe('PRV-003 item 4: rows that are no longer needed go by themselves', () => {
  let t: Awaited<ReturnType<typeof createTestDatabase>>;
  let timer: { stop(): void } | undefined;

  beforeEach(async () => {
    t = await createTestDatabase();
  });
  afterEach(async () => {
    timer?.stop();
    timer = undefined;
    await t.cleanup();
  });

  const ago = (ms: number) => new Date(Date.now() - ms);

  async function addSessions(): Promise<void> {
    const created = ago(8 * 24 * HOUR);
    await t.db.insert(user).values({ id: 'u1', name: 'Jana Kováčová', email: 'jana@example.test', emailVerified: true, createdAt: created, updatedAt: created });
    const row = { userId: 'u1', createdAt: created, updatedAt: created, ipAddress: '192.0.2.7', userAgent: 'test' };
    await t.db.insert(session).values([
      { ...row, id: 'old', token: 'token-old', expiresAt: ago(MINUTE) },
      { ...row, id: 'valid', token: 'token-valid', expiresAt: ago(-HOUR) },
    ]);
  }
  async function addVerifications(): Promise<void> {
    await t.db.insert(verification).values([
      { id: 'old', identifier: 'reset-old', value: 'u1', expiresAt: ago(MINUTE) },
      { id: 'valid', identifier: 'reset-valid', value: 'u1', expiresAt: ago(-HOUR) },
    ]);
  }
  async function addCounters(): Promise<void> {
    await t.db.insert(rateLimits).values([
      { key: 'old', windowStart: ago(24 * HOUR + MINUTE) },
      { key: 'valid', windowStart: ago(24 * HOUR - 5 * MINUTE) },
    ]);
  }

  const counters = async () => (await t.db.select().from(rateLimits)).map((r) => r.key);
  const sessions = async () => (await t.db.select().from(session)).map((r) => r.id);
  const verifications = async () => (await t.db.select().from(verification)).map((r) => r.id);

  it.each([
    ['rate_limits: 24 hours after the window started', addCounters, counters],
    ['session: once it has expired', addSessions, sessions],
    ['verification: once it has expired', addVerifications, verifications],
  ])('PRV-003 item 4: %s, an old row goes without any request and a valid row stays', async (_name, add, read) => {
    await add();
    expect((await read()).sort()).toEqual(['old', 'valid']);
    timer = startExpiredRowCleanup(t.db, { firstAfterMs: 10, everyMs: HOUR });
    await vi.waitFor(async () => expect(await read()).toEqual(['valid']), { timeout: 5000 });
  });

  it('PRV-003 item 4: a failed run writes one log line with a code, still cleans the other tables, and is tried again', async () => {
    await addCounters();
    await addSessions();
    await addVerifications();
    await t.db.execute(sql`ALTER TABLE rate_limits RENAME TO rate_limits_moved`);
    const lines: string[] = [];
    const logger = createLogger((line) => lines.push(line));

    timer = startExpiredRowCleanup(t.db, { firstAfterMs: 10, everyMs: HOUR, logger });
    await vi.waitFor(() => expect(lines).toHaveLength(1), { timeout: 5000 });
    timer.stop();
    expect(JSON.parse(lines[0]!)).toEqual({ level: 'warn', msg: 'expired row clean-up failed', code: '42P01', ts: expect.any(String) });
    expect(await sessions()).toEqual(['valid']);
    expect(await verifications()).toEqual(['valid']);

    // The interval, not only the first run, tries again: it fails until the table is back, then it cleans.
    timer = startExpiredRowCleanup(t.db, { firstAfterMs: HOUR, everyMs: 50, logger });
    await vi.waitFor(() => expect(lines.length).toBeGreaterThan(1), { timeout: 5000 });
    await t.db.execute(sql`ALTER TABLE rate_limits_moved RENAME TO rate_limits`);
    await vi.waitFor(async () => expect(await counters()).toEqual(['valid']), { timeout: 5000 });
  });

  it('PRV-004 AC1: a link copy that an older version of the app left on a deleted player goes, every other copy stays', async () => {
    const tournamentId = (await getOrCreateTournament(t.db)).id;
    await t.db.insert(players).values([
      { tournamentId, name: 'Anonymný hráč', personalTokenHash: DELETED_TOKEN_HASH, personalTokenEncrypted: 'left-over-not-real' },
      { tournamentId, name: 'Jana Kováčová', personalTokenHash: 'hash-not-real', personalTokenEncrypted: 'copy-not-real' },
      { tournamentId, name: 'Peter Novák', personalTokenHash: 'hash-not-real-2' },
    ]);
    timer = startExpiredRowCleanup(t.db, { firstAfterMs: 10, everyMs: HOUR });
    const copies = async () => Object.fromEntries((await t.db.select().from(players)).map((p) => [p.name, p.personalTokenEncrypted]));
    await vi.waitFor(async () => expect(await copies()).toEqual({ 'Anonymný hráč': null, 'Jana Kováčová': 'copy-not-real', 'Peter Novák': null }), { timeout: 5000 });
  });

  it('PRV-003 item 4: nothing is removed at the very moment it stops being valid, and it is right after', async () => {
    const now = new Date();
    await t.db.insert(verification).values({ id: 'edge', identifier: 'edge', value: 'u1', expiresAt: now });
    await t.db.insert(rateLimits).values({ key: 'edge', windowStart: new Date(now.getTime() - 24 * HOUR) });
    await removeExpiredRows(t.db, now);
    expect([await verifications(), await counters()]).toEqual([['edge'], ['edge']]);
    await removeExpiredRows(t.db, new Date(now.getTime() + 1));
    expect([await verifications(), await counters()]).toEqual([[], []]);
  });

  it('PRV-003 item 4: the server starts it, first after a second and then every 10 minutes', () => {
    const index = readFileSync(new URL('../index.ts', import.meta.url), 'utf8');
    expect(index).toMatch(/^startExpiredRowCleanup\(db, \{ logger \}\);$/m);
    const timeout = vi.spyOn(globalThis, 'setTimeout');
    const interval = vi.spyOn(globalThis, 'setInterval');
    try {
      startExpiredRowCleanup(t.db).stop();
      expect(timeout).toHaveBeenCalledWith(expect.any(Function), 1000);
      expect(interval).toHaveBeenCalledWith(expect.any(Function), 10 * MINUTE);
    } finally {
      timeout.mockRestore();
      interval.mockRestore();
    }
  });
});
