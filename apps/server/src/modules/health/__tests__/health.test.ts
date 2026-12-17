import { describe, expect, it, vi } from 'vitest';
import pg from 'pg';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createLogger } from '../../../lib/logger.js';
import { createApp } from '../../../app.js';
import { createLiveListener } from '../../live/listener.js';

type Ctx = Awaited<ReturnType<typeof createTestDatabase>>;

async function withListener<T>(ctx: Ctx, run: (listener: ReturnType<typeof createLiveListener>) => Promise<T>) {
  const listener = createLiveListener({ connectionString: ctx.connectionString, logger: createLogger(() => undefined) });
  await listener.start();
  try {
    return await run(listener);
  } finally {
    await listener.stop();
  }
}

describe('PLT-005 AC1: GET /health', () => {
  it('PLT-005 AC1: 200 ok when Postgres answers, all migrations are applied and the LISTEN connection is up', async () => {
    const ctx = await createTestDatabase();
    try {
      await withListener(ctx, async (listener) => {
        const app = createApp({ db: ctx.db, listener, logger: createLogger(() => undefined) });
        const res = await app.request('/health');
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ status: 'ok', checks: { database: 'ok', migrations: 'ok', live: 'ok' } });
        expect(res.headers.get('cache-control')).toBe('no-store');
        // The security headers still apply to /health.
        expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      });
    } finally {
      await ctx.cleanup();
    }
  });

  it('PLT-005 AC1: 503 when the LISTEN connection is not connected, or there is none', async () => {
    const ctx = await createTestDatabase();
    try {
      const quiet = createLogger(() => undefined);
      const none = await createApp({ db: ctx.db, logger: quiet }).request('/health');
      expect(none.status).toBe(503);
      expect(await none.json()).toEqual({ status: 'unavailable', checks: { database: 'ok', migrations: 'ok', live: 'down' } });

      const listener = createLiveListener({ connectionString: ctx.connectionString, logger: quiet });
      await listener.start();
      await listener.stop();
      const closed = await createApp({ db: ctx.db, listener, logger: quiet }).request('/health');
      expect(closed.status).toBe(503);
    } finally {
      await ctx.cleanup();
    }
  });

  it('PLT-005 AC1: 503 when Postgres does not answer within the time limit', async () => {
    const ctx = await createTestDatabase();
    try {
      await withListener(ctx, async (listener) => {
        const { createHealthRoutes } = await import('../routes.js');
        const route = createHealthRoutes(ctx.db, listener, {
          timeoutMs: 100,
          probe: (client) => client.query('SELECT pg_sleep(2)'),
        });
        const started = Date.now();
        const res = await route.request('/');
        expect(res.status).toBe(503);
        expect(Date.now() - started).toBeLessThan(1500);
        expect(await res.json()).toEqual({ status: 'unavailable', checks: { database: 'down', migrations: 'down', live: 'ok' } });
      });
    } finally {
      await ctx.cleanup();
    }
  });

  it('PLT-005 AC1: 503 when a migration of the folder is not applied', async () => {
    const ctx = await createTestDatabase();
    const folder = mkdtempSync(join(tmpdir(), 'health-migrations-'));
    try {
      mkdirSync(join(folder, 'meta'));
      // The journal lists one more migration than the database has applied.
      const applied = (await ctx.db.execute(sql`SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations`)).rows[0].n as number;
      const entries = Array.from({ length: applied + 1 }, (_, i) => ({ idx: i, tag: `000${i}_x`, when: i }));
      writeFileSync(join(folder, 'meta', '_journal.json'), JSON.stringify({ entries }));
      await withListener(ctx, async (listener) => {
        const { createHealthRoutes } = await import('../routes.js');
        const res = await createHealthRoutes(ctx.db, listener, { migrationsFolder: folder }).request('/');
        expect(res.status).toBe(503);
        expect(await res.json()).toEqual({ status: 'unavailable', checks: { database: 'ok', migrations: 'down', live: 'ok' } });
      });
    } finally {
      rmSync(folder, { recursive: true, force: true });
      await ctx.cleanup();
    }
  });

  it('PLT-005 AC1: a database with more migrations than the image lists stays healthy (rollback to an older image)', async () => {
    const ctx = await createTestDatabase();
    const folder = mkdtempSync(join(tmpdir(), 'health-migrations-'));
    try {
      mkdirSync(join(folder, 'meta'));
      const applied = (await ctx.db.execute(sql`SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations`)).rows[0].n as number;
      expect(applied).toBeGreaterThan(1);
      const entries = Array.from({ length: applied - 1 }, (_, i) => ({ idx: i, tag: `000${i}_x`, when: i }));
      writeFileSync(join(folder, 'meta', '_journal.json'), JSON.stringify({ entries }));
      await withListener(ctx, async (listener) => {
        const { createHealthRoutes } = await import('../routes.js');
        const res = await createHealthRoutes(ctx.db, listener, { migrationsFolder: folder }).request('/');
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ status: 'ok', checks: { database: 'ok', migrations: 'ok', live: 'ok' } });
      });
    } finally {
      rmSync(folder, { recursive: true, force: true });
      await ctx.cleanup();
    }
  });

  it('PLT-005 AC1: a hanging database over many probes never uses up the pool and never runs two checks at once', async () => {
    const ctx = await createTestDatabase();
    try {
      await withListener(ctx, async (listener) => {
        const { createHealthRoutes } = await import('../routes.js');
        const poolBefore = ctx.pool.totalCount;
        let active = 0;
        let maxActive = 0;
        let started = 0;
        const route = createHealthRoutes(ctx.db, listener, {
          timeoutMs: 100,
          cacheMs: 0,
          probe: async (client) => {
            started += 1;
            active += 1;
            maxActive = Math.max(maxActive, active);
            try {
              await client.query('SELECT pg_sleep(30)');
            } finally {
              active -= 1;
            }
          },
        });
        // 15 waves of 5 probes arriving together, each wave after the previous one ended: far more than the pool's 10 connections.
        for (let wave = 0; wave < 15; wave += 1) {
          const results = await Promise.all(Array.from({ length: 5 }, () => route.request('/')));
          expect(results.every((r) => r.status === 503)).toBe(true);
        }
        expect(started).toBeGreaterThanOrEqual(15);
        expect(maxActive).toBe(1);
        // The pool was never touched by the checks, and the server's own queries still work.
        expect(ctx.pool.totalCount).toBe(poolBefore);
        expect(ctx.pool.waitingCount).toBe(0);
        // Postgres also stops the sleeping queries itself (statement_timeout), a moment after the socket is gone.
        await vi.waitFor(
          async () => {
            const rows = await ctx.db.execute(sql`SELECT count(*)::int AS n FROM pg_stat_activity WHERE state = 'active' AND query LIKE '%pg_sleep(30)%' AND pid <> pg_backend_pid()`);
            expect(rows.rows[0].n).toBe(0);
          },
          { timeout: 3000, interval: 100 },
        );
      });
    } finally {
      await ctx.cleanup();
    }
  });

  it('PLT-005 AC1: a full pool does not make the server look dead', async () => {
    const ctx = await createTestDatabase();
    const held: pg.PoolClient[] = [];
    try {
      for (let i = 0; i < 10; i += 1) held.push(await ctx.pool.connect());
      await withListener(ctx, async (listener) => {
        const { createHealthRoutes } = await import('../routes.js');
        const res = await createHealthRoutes(ctx.db, listener).request('/');
        expect(res.status).toBe(200);
      });
    } finally {
      for (const c of held) c.release();
      await ctx.cleanup();
    }
  });

  it('PLT-005 AC1: the journal is read once, when the checker is made', async () => {
    const ctx = await createTestDatabase();
    const folder = mkdtempSync(join(tmpdir(), 'health-migrations-'));
    try {
      mkdirSync(join(folder, 'meta'));
      const journal = join(folder, 'meta', '_journal.json');
      writeFileSync(journal, JSON.stringify({ entries: [] }));
      await withListener(ctx, async (listener) => {
        const { createHealthChecker } = await import('../service.js');
        const check = createHealthChecker(ctx.db, listener, { migrationsFolder: folder, cacheMs: 0 });
        expect((await check()).ok).toBe(true);
        rmSync(journal);
        expect((await check()).ok).toBe(true);
      });
    } finally {
      rmSync(folder, { recursive: true, force: true });
      await ctx.cleanup();
    }
  });

  it('PLT-005 AC1: no rate limit, a flood of probes costs at most two database queries per interval, and the answer holds no host, version or data', async () => {
    const ctx = await createTestDatabase();
    try {
      await withListener(ctx, async (listener) => {
        const app = createApp({ db: ctx.db, listener, logger: createLogger(() => undefined) });
        const seen: string[] = [];
        const original = pg.Client.prototype.query;
        const spy = vi.spyOn(pg.Client.prototype, 'query').mockImplementation(function (this: pg.Client, ...args: unknown[]) {
          const first = args[0];
          seen.push(typeof first === 'string' ? first : ((first as { text?: string })?.text ?? ''));
          return (original as (...a: unknown[]) => unknown).apply(this, args);
        } as typeof original);
        let results: Response[];
        try {
          results = await Promise.all(Array.from({ length: 200 }, () => app.request('/health')));
        } finally {
          spy.mockRestore();
        }
        expect(results.every((r) => r.status === 200)).toBe(true);
        // 200 probes at once: exactly two queries reached Postgres (the answer check and the migration count).
        expect(seen.filter((q) => /SELECT 1|__drizzle_migrations/.test(q))).toHaveLength(2);
        const text = await results[0].text();
        expect(text).not.toMatch(/postgres|localhost|version|\d+\.\d+\.\d+|test_/i);
        expect(text).not.toContain(new URL(ctx.connectionString).hostname + ':');
      });
    } finally {
      await ctx.cleanup();
    }
  });

  it('PLT-005 AC1: successful probes write no log line, a failing one does', async () => {
    const ctx = await createTestDatabase();
    try {
      const lines: string[] = [];
      const logger = createLogger((l) => lines.push(l));
      await withListener(ctx, async (listener) => {
        const ok = createApp({ db: ctx.db, listener, logger });
        await ok.request('/health');
        await ok.request('/health');
        expect(lines).toEqual([]);
      });
      const down = createApp({ db: ctx.db, logger });
      await down.request('/health');
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain('"status":503');
    } finally {
      await ctx.cleanup();
    }
  });

  it('PLT-005 AC1: HEAD answers the same status as GET, without a body (a monitor may use HEAD)', async () => {
    const ctx = await createTestDatabase();
    try {
      await withListener(ctx, async (listener) => {
        const app = createApp({ db: ctx.db, listener, logger: createLogger(() => undefined) });
        const res = await app.request('/health', { method: 'HEAD' });
        expect(res.status).toBe(200);
        expect(await res.text()).toBe('');
      });
    } finally {
      await ctx.cleanup();
    }
  });

  it('PLT-005 AC1: the SPA fallback does not catch /health', async () => {
    const ctx = await createTestDatabase();
    const staticDir = mkdtempSync(join(tmpdir(), 'health-static-'));
    try {
      writeFileSync(join(staticDir, 'index.html'), '<html>spa</html>');
      const app = createApp({ db: ctx.db, staticDir, logger: createLogger(() => undefined) });
      const res = await app.request('/health');
      expect(res.headers.get('content-type')).toContain('application/json');
      expect(await res.text()).not.toContain('spa');
    } finally {
      rmSync(staticDir, { recursive: true, force: true });
      await ctx.cleanup();
    }
  });
});
