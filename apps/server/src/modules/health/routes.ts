import { Hono } from 'hono';
import type { Db } from '../../lib/db.js';
import { checkHealth, type HealthListener, type HealthOptions } from './service.js';

/**
 * `GET /health` (PLT-005 AC1): 200 when Postgres answers and the LISTEN client is connected, 503
 * otherwise. No login, no rate limit, never cached, and nothing but status words in the answer.
 */
export function createHealthRoutes(db: Db, listener?: HealthListener, options: HealthOptions = {}) {
  return new Hono().get('/', async (c) => {
    c.header('Cache-Control', 'no-store');
    const report = await checkHealth(db, listener, options);
    const body = {
      status: report.ok ? 'ok' : 'unavailable',
      checks: { database: report.database ? 'ok' : 'down', live: report.live ? 'ok' : 'down' },
    } as const;
    return c.json(body, report.ok ? 200 : 503);
  });
}
