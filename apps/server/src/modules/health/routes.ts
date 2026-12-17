import { Hono } from 'hono';
import type { Db } from '../../lib/db.js';
import { createHealthChecker, type HealthListener, type HealthOptions } from './service.js';

/**
 * `GET /health` (PLT-005 AC1): 200 `{"status":"ok"}` when Postgres answers, every migration is
 * applied and the LISTEN connection is up; otherwise 503 `{"status":"unavailable"}` with one word
 * per part. No login, no rate limit, never cached by clients, and nothing but status words in the
 * answer (no versions, hosts or error texts).
 */
export function createHealthRoutes(db: Db, listener?: HealthListener, options: HealthOptions = {}) {
  const check = createHealthChecker(db, listener, options);
  return new Hono().get('/', async (c) => {
    c.header('Cache-Control', 'no-store');
    const report = await check();
    const word = (ok: boolean) => (ok ? 'ok' : 'down');
    return c.json(
      {
        status: report.ok ? 'ok' : 'unavailable',
        checks: { database: word(report.database), migrations: word(report.migrations), live: word(report.live) },
      } as const,
      report.ok ? 200 : 503,
    );
  });
}
