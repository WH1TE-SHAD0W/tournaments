import { createHash } from 'node:crypto';
import { Hono } from 'hono';
import type { Context } from 'hono';
import { createDeviceLimiter, type DeviceLimiterOptions } from '../../lib/device-limit.js';
import type { Db } from '../../lib/db.js';
import { ERROR_CODES, errorResponse } from '../../lib/errors.js';
import { createLogger, type Logger } from '../../lib/logger.js';
import { createRateLimitService, getClientIp } from '../rate-limit/service.js';
import type { Auth } from './auth.js';
import { normalizeEmail } from './credentials.js';

/**
 * Better Auth routes that are reachable over HTTP (ADM-001 AC1, AC3). Everything else, among
 * them sign-up, change-email, change-password, update-user, delete-user and the social routes,
 * answers 404.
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
];

/** Wrong passwords allowed per browser (or per address, slowed down) inside the window. */
export const LOGIN_FAILURES_MAX = 10;
export const LOGIN_FAILURES_WINDOW_MS = 5 * 60 * 1000;
/** Reset and verification mails per account and hour; further requests get the same answer, no mail. */
export const MAIL_PER_ACCOUNT_MAX = 3;
export const MAIL_PER_ACCOUNT_WINDOW_MS = 60 * 60 * 1000;

const VERIFICATION_ANSWER = { status: true };
const RESET_ANSWER = { status: true, message: 'If this email exists in our system, check your email for the reset link' };

export interface AuthRoutesOptions {
  /** Signs the device cookie (BETTER_AUTH_SECRET). */
  secret?: string;
  /** The app's public origin; a request from another Origin is refused. */
  appOrigin?: string;
  logger?: Logger;
  /** Overrides for the sign-in limiter; for tests of the queue. */
  limits?: Partial<DeviceLimiterOptions>;
}

async function readJson(request: Request): Promise<Record<string, unknown> | undefined> {
  try {
    const body: unknown = await request.clone().json();
    return body && typeof body === 'object' ? (body as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** The session token is the cookie's business; the browser code never needs it in a body. */
async function withoutToken(response: Response): Promise<Response> {
  if (response.status !== 200 || !response.headers.get('content-type')?.includes('application/json')) {
    return response;
  }
  const body = (await response.clone().json().catch(() => undefined)) as Record<string, unknown> | null | undefined;
  if (!body || typeof body !== 'object') {
    return response;
  }
  delete body.token;
  const nested = body.session as Record<string, unknown> | undefined;
  if (nested && typeof nested === 'object') {
    delete nested.token;
  }
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  return new Response(JSON.stringify(body), { status: response.status, headers });
}

/**
 * Mounts Better Auth under /api/auth on the app's own database.
 * - Answers carry `Cache-Control: no-store`, and an error answer is `{ code }` only, no prose.
 * - Only JSON bodies are accepted (Better Auth would also take a form, which would slip past the
 *   limit below), and a request from another Origin is refused.
 * - Wrong passwords: see `createDeviceLimiter`. Nobody is locked out through the shared venue
 *   address; only a browser that signed in before can be refused, and only that browser.
 * - Reset and verification mails: three per account and hour, always the same 200 answer; the
 *   shared address never blocks them.
 */
export function createAuthRoutes(auth: Auth, db: Db, options: AuthRoutesOptions = {}) {
  const limits = createRateLimitService();
  const logger = options.logger ?? createLogger();
  const deviceLimiter = createDeviceLimiter({
    db,
    scope: 'admin',
    secret: options.secret ?? 'development-only-device-secret',
    clientAddress: getClientIp,
    logger,
    max: LOGIN_FAILURES_MAX,
    windowMs: LOGIN_FAILURES_WINDOW_MS,
    ...options.limits,
  });

  // An APP_ORIGIN with a trailing slash must still match the browser's Origin, which never has one.
  const allowedOrigin = options.appOrigin ? new URL(options.appOrigin).origin : undefined;
  const json = (c: Context, status: 400 | 403 | 415 | 429 | 503, body: Record<string, unknown>) => c.json(body, status);

  return new Hono()
    .use('*', async (c, next) => {
      await next();
      c.header('Cache-Control', 'no-store');
    })
    .all('/*', async (c) => {
      const path = c.req.path.replace(/^\/api\/auth/, '') || '/';
      if (!ALLOWED_ROUTES.some((r) => r.method === c.req.method && r.test(path))) {
        return errorResponse(c, 404, ERROR_CODES.NOT_FOUND);
      }

      if (c.req.method === 'POST') {
        const origin = c.req.header('origin');
        if (allowedOrigin && origin && origin !== allowedOrigin) {
          return errorResponse(c, 403, ERROR_CODES.FORBIDDEN);
        }
        if (!c.req.header('content-type')?.toLowerCase().startsWith('application/json')) {
          return json(c, 415, { code: 'UNSUPPORTED_MEDIA_TYPE' });
        }
      }

      const body = c.req.method === 'POST' ? await readJson(c.req.raw) : undefined;
      const email = typeof body?.email === 'string' && body.email.trim() ? normalizeEmail(body.email) : undefined;

      // Reset and verification mails: counted per account; over the cap the answer is the same, without a mail.
      if (path === '/request-password-reset' || path === '/send-verification-email') {
        if (!email) {
          return json(c, 400, { code: ERROR_CODES.VALIDATION_ERROR });
        }
        const key = `auth-mail:${createHash('sha256').update(email).digest('hex')}`;
        const state = await limits.hit(db, key, MAIL_PER_ACCOUNT_MAX, MAIL_PER_ACCOUNT_WINDOW_MS);
        if (!state.allowed) {
          // Over the cap: the same normal answer as an accepted request, and no mail.
          return c.json(path === '/request-password-reset' ? RESET_ANSWER : VERIFICATION_ANSWER, 200);
        }
      }

      let attempt: Awaited<ReturnType<typeof deviceLimiter.begin>> | undefined;
      if (path === '/sign-in/email') {
        if (!email) {
          return json(c, 400, { code: ERROR_CODES.VALIDATION_ERROR });
        }
        attempt = await deviceLimiter.begin(c, email);
        if (attempt.busy) {
          // Not a lock: the queue for an address that guesses is full or slow, and the next try may work.
          c.header('Retry-After', String(attempt.busy.retryAfterSeconds));
          return json(c, 503, { code: 'SERVER_BUSY' });
        }
        if (attempt.refused) {
          const seconds = String(attempt.refused.retryAfterSeconds);
          c.header('Retry-After', seconds);
          c.header('X-Retry-After', seconds);
          return json(c, 429, { code: ERROR_CODES.RATE_LIMITED, retryAfter: attempt.refused.retryAfterSeconds });
        }
      }

      let response: Response;
      try {
        response = await auth.handler(c.req.raw);
        if (attempt) {
          response = await attempt.finish(response);
        }
      } finally {
        attempt?.release();
      }
      if (response.status < 400) {
        return path === '/sign-in/email' || path === '/get-session' ? withoutToken(response) : response;
      }
      // Error answers: keep Better Auth's code, drop its English message.
      let code: string = ERROR_CODES.BAD_REQUEST;
      try {
        const errorBody = (await response.clone().json()) as { code?: unknown };
        if (typeof errorBody.code === 'string') {
          code = errorBody.code;
        }
      } catch {
        // not JSON: keep the generic code
      }
      return c.json({ code }, response.status as 400 | 401 | 403 | 404 | 409 | 429 | 500);
    });
}
