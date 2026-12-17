import { Hono } from 'hono';
import { getPublicConfig } from './service.js';

type ConfigEnv = Readonly<Record<string, string | undefined>>;

/**
 * GET / (mounted at `/api/config`): the public settings the web app needs at
 * start, so one image serves staging and production (#699). No database, no
 * player or tournament data (that is a different route). The answer is the same
 * for everyone, so browsers may keep it for a minute (`max-age=60`): the values
 * change only when the stack is restarted with a new `.env`, so after such a
 * restart a page may use the old values for up to a minute. Cloudflare does not
 * cache JSON by default, so this saves the browser's own repeat requests, not the
 * server's load from many viewers; the edge rate limit covers a flood.
 */
export function createPublicConfigRoutes(getEnv: () => ConfigEnv = () => process.env) {
  return new Hono().get('/', (c) => {
    c.header('Cache-Control', 'public, max-age=60');
    return c.json(getPublicConfig(getEnv()));
  });
}
