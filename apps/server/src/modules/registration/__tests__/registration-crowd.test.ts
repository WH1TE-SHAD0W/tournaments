import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { createPublicRegistrationRoutes } from '../routes.js';
import { verifyTurnstileToken } from '../turnstile.js';
import { getOrCreateTournament } from '../../tournament/service.js';
import { createTournamentRoutes } from '../../tournament/routes.js';
import { idempotencyRequests } from '../../idempotency/schema.js';
import { rateLimits } from '../../rate-limit/schema.js';
import { players } from '../schema.js';
import { hashPersonalToken } from '../service.js';

const FIRST = ['Jozef', 'Mária', 'Peter', 'Lucia', 'Martin', 'Zuzana', 'Ján', 'Katarína', 'Eva', 'Tomáš'];
const LAST = ['Horváth', 'Kováčová', 'Novák', 'Szabová', 'Tóth', 'Balážová', 'Varga', 'Molnárová', 'Hudák', 'Kráľ'];

async function openRegistration(db: Awaited<ReturnType<typeof createTestDatabase>>['db']) {
  await getOrCreateTournament(db);
  const mockAdminAuth = async (_c: unknown, next: () => Promise<Response | void>) => next();
  const admin = new Hono().route('/api/tournament', createTournamentRoutes(db, mockAdminAuth));
  const res = await admin.request('/api/tournament', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-open-crowd' },
    body: JSON.stringify({ registrationAction: 'open' }),
  });
  return ((await res.json()) as { registrationKey: string }).registrationKey;
}

function submit(app: ReturnType<typeof createApp>, key: string, id: string, name: string, age: number) {
  return app.request('/api/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-request-id': id, 'cf-connecting-ip': '198.51.100.77' },
    body: JSON.stringify({ name, age, sex: 'M', t: key, cfTurnstileToken: 'test-valid-turnstile-token', parentConsent: true }),
  });
}

describe('PLT-004 AC1 & REG-004: a crowd registering from one IP address', () => {
  it('PLT-004 AC1: 200 different people, 20 at a time from one address, all succeed, none lost or doubled', async () => {
    const oldDbUrl = process.env.DATABASE_URL;
    const { db, connectionString, cleanup } = await createTestDatabase();
    try {
      process.env.DATABASE_URL = connectionString;
      const key = await openRegistration(db);
      const app = createApp({ db });

      const people = Array.from({ length: 200 }, (_v, i) => ({
        id: `req-crowd-${i}`,
        name: `${FIRST[i % 10]} ${LAST[Math.floor(i / 10) % 10]}${i >= 100 ? ' ml.' : ''}`,
        age: 18 + (i % 40),
      }));
      // names are unique per (first, last, suffix) combination
      expect(new Set(people.map((p) => `${p.name}|${p.age}`)).size).toBe(200);

      const results: Array<{ person: (typeof people)[number]; status: number; ms: number; body: { player?: { id: string }; personalToken?: string } }> = [];
      // Public reads (the form's key check, the nearest public read that exists) run all the while.
      let registering = true;
      const reads: number[] = [];
      const readerStatuses: number[] = [];
      const reader = (async () => {
        while (registering) {
          const t0 = performance.now();
          const res = await app.request(`/api/register?t=${key}`);
          reads.push(performance.now() - t0);
          readerStatuses.push(res.status);
          await new Promise((r) => setTimeout(r, 25));
        }
      })();
      const started = performance.now();
      for (let i = 0; i < people.length; i += 20) {
        const batch = people.slice(i, i + 20);
        const settled = await Promise.all(
          batch.map(async (person) => {
            const t0 = performance.now();
            const res = await submit(app, key, person.id, person.name, person.age);
            return { person, status: res.status, ms: performance.now() - t0, body: (await res.json()) as { player?: { id: string }; personalToken?: string } };
          }),
        );
        results.push(...settled);
      }
      const total = performance.now() - started;
      registering = false;
      await reader;
      expect(reads.length).toBeGreaterThan(5);
      expect(readerStatuses.every((st) => st === 200)).toBe(true);
      process.stderr.write(`READS n=${reads.length} slowest=${Math.round(Math.max(...reads))}ms\n`);
      const slowest = Math.max(...results.map((r) => r.ms));
      process.stderr.write(`CROWD total=${Math.round(total)}ms slowest=${Math.round(slowest)}ms\n`);

      expect(results.filter((r) => r.status !== 201)).toHaveLength(0);
      const rows = await db.select().from(players);
      expect(rows).toHaveLength(200);
      expect(new Set(rows.map((p) => p.id)).size).toBe(200);
      expect(rows.filter((p) => p.isDuplicate)).toHaveLength(0);
      // every personal link works: the returned token hashes to the stored hash of that very player
      const byId = new Map(rows.map((p) => [p.id, p]));
      const tokens = new Set<string>();
      for (const r of results) {
        const player = byId.get(r.body.player!.id)!;
        expect(player.name).toBe(r.person.name);
        expect(hashPersonalToken(r.body.personalToken!)).toBe(player.personalTokenHash);
        tokens.add(r.body.personalToken!);
      }
      expect(tokens.size).toBe(200);
      const [counter] = await db.select().from(rateLimits).where(eq(rateLimits.key, 'ratelimit:198.51.100.77'));
      expect(counter.count).toBe(200);
    } finally {
      if (oldDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = oldDbUrl;
      await cleanup();
    }
  }, 120_000);

  it('PLT-004 AC1 & AC2: attempt 601 gets 429 with the seconds to wait; a replayed request id uses up nothing; a 429 is not stored', async () => {
    const oldDbUrl = process.env.DATABASE_URL;
    const { db, connectionString, cleanup } = await createTestDatabase();
    try {
      process.env.DATABASE_URL = connectionString;
      const key = await openRegistration(db);
      const app = createApp({ db });
      const ip = 'ratelimit:198.51.100.77';
      // Put the counter at 599 for this address, window just started.
      await db.insert(rateLimits).values({ key: ip, count: 599, windowStart: new Date() });

      const first = await submit(app, key, 'req-600', 'Jozef Horváth', 30); // attempt 600: allowed
      expect(first.status).toBe(201);
      const replay = await submit(app, key, 'req-600', 'Jozef Horváth', 30); // same id: replay, free
      expect(replay.status).toBe(201);
      expect(replay.headers.get('X-Idempotent-Replay')).toBe('true');
      const [afterReplay] = await db.select().from(rateLimits).where(eq(rateLimits.key, ip));
      expect(afterReplay.count).toBe(600);

      const refused = await submit(app, key, 'req-601', 'Mária Kováčová', 31); // attempt 601
      expect(refused.status).toBe(429);
      const body = (await refused.json()) as { code: string; retryAfter: number };
      expect(body.code).toBe('RATE_LIMITED');
      expect(body.retryAfter).toBeGreaterThan(0);
      expect(Number(refused.headers.get('Retry-After'))).toBeGreaterThan(0);
      // the 429 is not cached under its request id, so trying again after the window works
      const stored = await db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, 'req-601'));
      expect(stored).toHaveLength(0);
      await db.update(rateLimits).set({ windowStart: new Date(Date.now() - 11 * 60 * 1000) }).where(eq(rateLimits.key, ip));
      const retry = await submit(app, key, 'req-601', 'Mária Kováčová', 31);
      expect(retry.status).toBe(201);
      expect(await db.select().from(players)).toHaveLength(2);
    } finally {
      if (oldDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = oldDbUrl;
      await cleanup();
    }
  });

  it('PLT-004 AC1: REGISTRATION_RATE_LIMIT sets the limit; an empty value counts as absent (600)', async () => {
    const { parseEnv } = await import('../../../lib/env.js');
    const base = { DATABASE_URL: 'postgres://u:p@localhost:5432/d' };
    expect(parseEnv(base).REGISTRATION_RATE_LIMIT).toBe(600);
    expect(parseEnv({ ...base, REGISTRATION_RATE_LIMIT: '' }).REGISTRATION_RATE_LIMIT).toBe(600);
    expect(parseEnv({ ...base, REGISTRATION_RATE_LIMIT: '1200' }).REGISTRATION_RATE_LIMIT).toBe(1200);
    expect(() => parseEnv({ ...base, REGISTRATION_RATE_LIMIT: '12.5' })).toThrow();
    expect(() => parseEnv({ ...base, REGISTRATION_RATE_LIMIT: 'lots' })).toThrow();
    expect(() => parseEnv({ ...base, REGISTRATION_RATE_LIMIT: '0' })).toThrow();
  });

  it('REG-005 AC1: concurrent registrations cannot overshoot the player cap (lock taken before the count)', async () => {
    const oldDbUrl = process.env.DATABASE_URL;
    const { db, connectionString, cleanup } = await createTestDatabase();
    try {
      process.env.DATABASE_URL = connectionString;
      const key = await openRegistration(db);
      const mockAdminAuth = async (_c: unknown, next: () => Promise<Response | void>) => next();
      const admin = new Hono().route('/api/tournament', createTournamentRoutes(db, mockAdminAuth));
      const set = await admin.request('/api/tournament', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-cap-crowd' },
        body: JSON.stringify({ settings: JSON.stringify({ playerCap: 3, waitlistEnabled: true }) }),
      });
      expect(set.status).toBe(200);
      const app = createApp({ db });
      const res = await Promise.all(
        Array.from({ length: 12 }, (_v, i) => submit(app, key, `req-cap-${i}`, `${FIRST[i % 10]} ${LAST[i % 7]}`, 20 + i)),
      );
      expect(res.every((r) => r.status === 201)).toBe(true);
      const rows = await db.select().from(players);
      expect(rows.filter((p) => p.status === 'active')).toHaveLength(3);
      expect(rows.filter((p) => p.status === 'waitlist')).toHaveLength(9);
    } finally {
      if (oldDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = oldDbUrl;
      await cleanup();
    }
  });

  it('PLT-004 AC1 & PLT-001 AC2: an id first used on an admin route replays nothing on /register (409 CONFLICT, no data)', async () => {
    const oldDbUrl = process.env.DATABASE_URL;
    const { db, connectionString, cleanup } = await createTestDatabase();
    try {
      process.env.DATABASE_URL = connectionString;
      const key = await openRegistration(db);
      const app = createApp({ db });
      await db.insert(idempotencyRequests).values({
        requestId: 'req-admin-id',
        route: '/api/admin/players',
        status: 201,
        responseBody: JSON.stringify({ player: { name: 'Jozef Horváth', email: 'jozef@example.test' }, personalToken: 'test-token-not-real' }),
      });
      const res = await submit(app, key, 'req-admin-id', 'Mária Kováčová', 31);
      expect(res.status).toBe(409);
      const text = await res.text();
      expect(text).not.toMatch(/Jozef|example|test-token/);
      expect(await db.select().from(players)).toHaveLength(0);
    } finally {
      if (oldDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = oldDbUrl;
      await cleanup();
    }
  });

  it('REG-002 AC3: Turnstile unreachable gives 503 (not stored, same id works on retry); a real refusal gives 403 TURNSTILE_FAILED', async () => {
    const oldDbUrl = process.env.DATABASE_URL;
    const { db, connectionString, cleanup } = await createTestDatabase();
    try {
      process.env.DATABASE_URL = connectionString;
      const key = await openRegistration(db);
      let answer: 'valid' | 'invalid' | 'unavailable' = 'unavailable';
      const app = new Hono().route('/api/register', createPublicRegistrationRoutes(db, { verifyTurnstile: async () => answer }));
      const send = (id: string) =>
        app.request('/api/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-request-id': id, 'cf-connecting-ip': '198.51.100.8' },
          body: JSON.stringify({ name: 'Jozef Horváth', age: 30, sex: 'M', t: key, cfTurnstileToken: 'token-not-real' }),
        });
      const down = await send('req-ts-1');
      expect(down.status).toBe(503);
      expect(await db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, 'req-ts-1'))).toHaveLength(0);
      answer = 'valid';
      expect((await send('req-ts-1')).status).toBe(201);

      answer = 'invalid';
      const refused = await send('req-ts-2');
      expect(refused.status).toBe(403);
      expect(((await refused.json()) as { code: string }).code).toBe('TURNSTILE_FAILED');
    } finally {
      if (oldDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = oldDbUrl;
      await cleanup();
    }
  });

  it('REG-002 AC3: verifyTurnstileToken tells unreachable, slow or erroring (unavailable) from a refusal (invalid)', async () => {
    process.env.TURNSTILE_SECRET_KEY = 'test-secret-not-real';
    try {
      const reply = (ok: boolean, success: boolean) => async () => ({ ok, json: async () => ({ success }) });
      expect(await verifyTurnstileToken('token-not-real', '198.51.100.1', reply(true, true))).toBe('valid');
      expect(await verifyTurnstileToken('token-not-real', '198.51.100.1', reply(true, false))).toBe('invalid');
      expect(await verifyTurnstileToken('token-not-real', '198.51.100.1', reply(false, false))).toBe('unavailable');
      expect(await verifyTurnstileToken('token-not-real', undefined, async () => { throw new Error('network down'); })).toBe('unavailable');
      expect(await verifyTurnstileToken('', undefined, reply(true, true))).toBe('invalid');
    } finally {
      delete process.env.TURNSTILE_SECRET_KEY;
    }
  });

  it('PLT-001 AC2 & REG-002 AC3: the same request id twice at once: one player, both get the first answer, Turnstile asked once; the client address comes from getClientIp', async () => {
    const oldDbUrl = process.env.DATABASE_URL;
    const { db, connectionString, cleanup } = await createTestDatabase();
    try {
      process.env.DATABASE_URL = connectionString;
      const key = await openRegistration(db);
      let calls = 0;
      const seenIps: Array<string | undefined> = [];
      const app = new Hono().route(
        '/api/register',
        createPublicRegistrationRoutes(db, {
          verifyTurnstile: async (_token, ip) => {
            calls++;
            seenIps.push(ip);
            await new Promise((r) => setTimeout(r, 150));
            return calls === 1 ? 'valid' : 'invalid'; // a token works once
          },
        }),
      );
      const send = () =>
        app.request('/api/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-twice', 'cf-connecting-ip': '198.51.100.9', 'x-forwarded-for': '203.0.113.50' },
          body: JSON.stringify({ name: 'Jozef Horváth', age: 30, sex: 'M', t: key, cfTurnstileToken: 'token-not-real' }),
        });
      const [a, b] = await Promise.all([send(), send()]);
      expect([a.status, b.status]).toEqual([201, 201]);
      expect(await a.text()).toBe(await b.text());
      expect(calls).toBe(1);
      expect(seenIps).toEqual(['198.51.100.9']);
      expect(await db.select().from(players)).toHaveLength(1);
      const [counter] = await db.select().from(rateLimits).where(eq(rateLimits.key, 'ratelimit:198.51.100.9'));
      expect(counter.count).toBe(1);
    } finally {
      if (oldDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = oldDbUrl;
      await cleanup();
    }
  });
});
