import type { MiddlewareHandler } from 'hono';

const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';

const PLAIN_HOSTNAME_RE = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i;

/**
 * Origin of the Sentry ingest host named by a DSN. Only an https URL with a
 * plain hostname (letters, digits, dots, hyphens; no `*`, `;` or other CSP
 * syntax) is accepted; anything else is ignored and the CSP stays unchanged.
 */
export function sentryIngestOrigin(dsn: string | undefined): string | undefined {
  const value = dsn?.trim();
  if (!value) {
    return undefined;
  }
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !PLAIN_HOSTNAME_RE.test(url.hostname)) {
      return undefined;
    }
    return url.origin;
  } catch {
    return undefined;
  }
}

/**
 * Build the Content-Security-Policy header allowing only the app's own origin,
 * Cloudflare Turnstile and, when a Sentry DSN is configured, its ingest origin
 * (PLT-006).
 */
export function buildCspHeader(sentryDsn: string | undefined = process.env.SENTRY_DSN): string {
  const ingest = sentryIngestOrigin(sentryDsn);
  return [
    "default-src 'self'",
    `script-src 'self' ${TURNSTILE_ORIGIN}`,
    `frame-src ${TURNSTILE_ORIGIN}`,
    `connect-src 'self' ${TURNSTILE_ORIGIN}${ingest ? ` ${ingest}` : ''}`,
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
