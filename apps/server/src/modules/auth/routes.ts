import { createHash } from 'node:crypto';
import { Hono } from 'hono';
import type { Db } from '../../lib/db.js';
import { ERROR_CODES, errorResponse } from '../../lib/errors.js';
import { createRateLimitMiddleware, createRateLimitService, getClientIp } from '../rate-limit/service.js';
import type { Auth } from './auth.js';
import { normalizeEmail } from './credentials.js';

/**
 * Better Auth routes that are reachable over HTTP (ADM-001 AC1, AC3). Everything else, among
 * them sign-up, change-email, update-user, delete-user and the social routes, answers 404.
 */
const ALLOWED_ROUTES: ReadonlyArray<{ method: string; test: (path: string) => boolean }> = [
  { method: 'POST', test: (p) => p === '/sign-in/email' },
  { method: 'POST', test: (p) => p === '/sign-out' },
  { method: 'GET', test: (p) => p === '/get-session' },
  { method: 'POST', test: (p) => p === '/request-password-reset' },
  { method: 'GET', test: (p) => /^\/reset-password\/[^/]+$/.test(p) },
  { method: 'POST', test: (p) => p === '/reset-password' },
  { method: 'POST', test: (p) => p === '/send-verification-email' },
  { method: 'GET', test: (p) => p === '/verify-email' },
  { method: 'POST', test: (p) => p === '/change-password' },
];

/** Wrong passwords allowed per account and client address inside the window (see routes.test). */
export const LOGIN_FAILURES_MAX = 10;
export const LOGIN_FAILURES_WINDOW_MS = 5 * 60 * 1000;

function loginKey(email: string, ip: string): string {
  // The address is hashed so that no email ends up in the table (PRV-001).
  return `login-fail:${createHash('sha256').update(normalizeEmail(email)).digest('hex')}:${ip}`;
}

async function readEmail(request: Request): Promise<string | undefined> {
  try {
    const body = (await request.clone().json()) as { email?: unknown };
    return typeof body.email === 'string' ? body.email : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Mounts Better Auth under /api/auth on the app's own database.
 * - Answers carry `Cache-Control: no-store`, and an error answer is `{ code }` only, no prose.
 * - Wrong passwords: 10 per account and client address per 5 minutes, then 429 for the rest of
 *   that window. At the venue everybody shares one address, so an outsider there can block an
 *   admin on that address for at most 5 minutes at a time, never the account on other networks.
 * - The mail-sending routes are limited per address.
 */
export function createAuthRoutes(auth: Auth, db: Db) {
  const limits = createRateLimitService();
  const mailLimit = createRateLimitMiddleware(db, {
    max: 20,
    windowMs: 10 * 60 * 1000,
    keyGenerator: (c) => `auth-mail:${getClientIp(c)}`,
  });

  return new Hono()
    .use('*', async (c, next) => {
      await next();
      c.header('Cache-Control', 'no-store');
    })
    .use('/request-password-reset', mailLimit)
    .use('/send-verification-email', mailLimit)
    .all('/*', async (c) => {
      const path = c.req.path.replace(/^\/api\/auth/, '') || '/';
      if (!ALLOWED_ROUTES.some((r) => r.method === c.req.method && r.test(path))) {
        return errorResponse(c, 404, ERROR_CODES.NOT_FOUND);
      }

      let failureKey: string | undefined;
      if (path === '/sign-in/email') {
        const email = await readEmail(c.req.raw);
        if (email) {
          failureKey = loginKey(email, getClientIp(c));
          const state = await limits.check(db, failureKey, LOGIN_FAILURES_MAX, LOGIN_FAILURES_WINDOW_MS);
          if (!state.allowed) {
            c.header('Retry-After', String(state.retryAfterSeconds));
            c.header('X-Retry-After', String(state.retryAfterSeconds));
            return c.json({ code: ERROR_CODES.RATE_LIMITED, retryAfter: state.retryAfterSeconds }, 429);
          }
        }
      }

      const response = await auth.handler(c.req.raw);

      if (failureKey && response.status >= 400) {
        await limits.hit(db, failureKey, LOGIN_FAILURES_MAX, LOGIN_FAILURES_WINDOW_MS);
      }
      if (response.status < 400 || (response.status >= 300 && response.status < 400)) {
        return response;
      }
      // Error answers: keep Better Auth's code, drop its English message.
      let code: string = ERROR_CODES.BAD_REQUEST;
      try {
        const body = (await response.clone().json()) as { code?: unknown };
        if (typeof body.code === 'string') {
          code = body.code;
        }
      } catch {
        // not JSON: keep the generic code
      }
      return c.json({ code }, response.status as 400 | 401 | 403 | 404 | 409 | 429 | 500);
    });
}
