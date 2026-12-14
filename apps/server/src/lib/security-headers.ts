import type { MiddlewareHandler } from 'hono';

const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';

/**
 * Build the Content-Security-Policy header allowing only the app's own origin
 * and Cloudflare Turnstile (Sentry ingest will be added with PLT-006).
 */
export function buildCspHeader(): string {
  return [
    "default-src 'self'",
    `script-src 'self' ${TURNSTILE_ORIGIN}`,
    `frame-src ${TURNSTILE_ORIGIN}`,
    `connect-src 'self' ${TURNSTILE_ORIGIN}`,
    "img-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/**
 * Hono middleware that sets security headers on every response (API routes,
 * static SPA assets, 404s, and unhandled error responses).
 */
export function securityHeaders(): MiddlewareHandler {
  const csp = buildCspHeader();

  return async (c, next) => {
    try {
      await next();
    } finally {
      if (c.finalized) {
        c.res.headers.set('Referrer-Policy', 'no-referrer');
        c.res.headers.set('X-Content-Type-Options', 'nosniff');
        c.res.headers.set('Content-Security-Policy', csp);
      }
    }
  };
}
