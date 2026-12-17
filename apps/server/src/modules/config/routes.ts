import { Hono } from 'hono';
import { getPublicConfig } from './service.js';

type ConfigEnv = Readonly<Record<string, string | undefined>>;

/**
 * GET / (mounted at `/api/config`): the public settings the web app needs at
 * start, so one image serves staging and production (#699). No database, no
 * player or tournament data (that is a different route). The answer is the same
 * for everyone, so it may be cached briefly: the values change only when the
 * stack is restarted with a new `.env`, and a minute keeps 250 viewers who open
 * the page together from each costing a request.
 */
export function createPublicConfigRoutes(getEnv: () => ConfigEnv = () => process.env) {
  return new Hono().get('/', (c) => {
    c.header('Cache-Control', 'public, max-age=60');
    return c.json(getPublicConfig(getEnv()));
  });
}
