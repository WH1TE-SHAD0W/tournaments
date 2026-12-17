import type { MiddlewareHandler } from 'hono';

const NO_CACHE = 'no-cache';
const IMMUTABLE = 'public, max-age=31536000, immutable';
const REVALIDATED_PATHS = new Set(['/sw.js', '/manifest.webmanifest']);

/**
 * Cache-Control for the built SPA (PLT-010 AC2, PLT-008). Set after the static handlers ran,
 * because `serveStatic` builds its response itself:
 * - the page (`/`, `/index.html` and every path that falls back to it), `sw.js` and
 *   `manifest.webmanifest` are revalidated on every use, so a deploy or a rollback reaches
 *   phones at once;
 * - existing files under `/assets/` are content-hashed and never change: cached for a year;
 * - anything else, and every non-200 answer, gets no header.
 */
export function staticCacheHeaders(isApiPath: (path: string) => boolean): MiddlewareHandler {
  return async (c, next) => {
    await next();
    const path = c.req.path;
    if (isApiPath(path) || c.res.status !== 200 || c.res.headers.has('cache-control')) {
      return;
    }
    const contentType = c.res.headers.get('content-type') ?? '';
    if (path.startsWith('/assets/')) {
      c.res.headers.set('Cache-Control', IMMUTABLE);
    } else if (REVALIDATED_PATHS.has(path) || contentType.includes('text/html')) {
      c.res.headers.set('Cache-Control', NO_CACHE);
    }
  };
}
