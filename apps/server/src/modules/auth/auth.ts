import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import type { Db } from '../../lib/db.js';
import * as schema from '../../db/schema.js';
import { ADMIN_PASSWORD_MAX_LENGTH, ADMIN_PASSWORD_MIN_LENGTH } from '../../lib/env.js';
import { safeDbErrorCode } from './credentials.js';
import { createLogger } from '../../lib/logger.js';
import { sendVerificationEmailSlovak, sendPasswordResetSlovak } from '../../lib/mailer.js';

const logger = createLogger();

/** Settings that come from the environment; passed in so tests can choose their own. */
export interface AuthSettings {
  /** Public origin of the app, e.g. the tunnel's https address (APP_ORIGIN). */
  appOrigin?: string;
  /** Signing secret for cookies and tokens (BETTER_AUTH_SECRET). */
  secret?: string;
  /** True in production: then APP_ORIGIN is required (default from NODE_ENV). */
  production?: boolean;
  /** Mail senders; the defaults use the app's mailer. Tests pass fakes. */
  mail?: {
    sendPasswordReset(to: string, url: string): Promise<unknown>;
    sendVerification(to: string, url: string): Promise<unknown>;
  };
}

/**
 * Sends a mail without making the caller wait for it. A reset request for a known address would
 * otherwise answer later than one for an unknown address, which tells an outsider which
 * addresses have an account. A failure is logged as a code only (no address, no link).
 */
function sendInBackground(send: () => Promise<unknown>): void {
  void Promise.resolve()
    .then(send)
    .catch(() => logger.error('Sending an authentication email failed'));
}

export function readAuthSettings(env: NodeJS.ProcessEnv = process.env): AuthSettings {
  return {
    appOrigin: env.APP_ORIGIN?.trim() || undefined,
    secret: env.BETTER_AUTH_SECRET || undefined,
    production: env.NODE_ENV === 'production',
  };
}

/**
 * Better Auth for the admin sign-in (ADM-001), on the app's own database instance.
 * - Stored in Postgres via the Drizzle adapter; email and password only.
 * - There is no public sign-up: accounts come from the environment (seed.ts, ADM-001 AC3).
 *   Every sign-up request that arrives over HTTP is refused by the hook below; `app.ts` only
 *   forwards an allowlist of routes as a second layer. Server-side calls of `auth.api` (tests,
 *   fixtures) are not HTTP requests and are not touched.
 * - Behind the Cloudflare tunnel: base URL and trusted origin come from APP_ORIGIN, cookies are
 *   HttpOnly, SameSite=Lax and Secure on https, the client address comes from the header the
 *   app already trusts (cf-connecting-ip, then x-forwarded-for; see getClientIp).
 * - Better Auth's own rate limiter is off: wrong passwords are limited in Postgres (routes.ts).
 */
export function createAuth(db: Db, settings: AuthSettings = readAuthSettings()) {
  const mail = settings.mail ?? { sendPasswordReset: sendPasswordResetSlovak, sendVerification: sendVerificationEmailSlovak };
  // Without a base address Better Auth takes it from the request, so a forged Host header could
  // end up in a reset link. In production the server therefore does not start without APP_ORIGIN.
  if (settings.production && !settings.appOrigin) {
    throw new Error('APP_ORIGIN must be set in production (the base address of the sign-in links)');
  }
  const origin = settings.appOrigin ? new URL(settings.appOrigin).origin : undefined;
  const secure = origin?.startsWith('https://') ?? false;
  return betterAuth({
    appName: 'Rally',
    baseURL: origin,
    secret: settings.secret,
    trustedOrigins: origin ? [origin] : [],
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
      },
    }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: ADMIN_PASSWORD_MIN_LENGTH,
      maxPasswordLength: ADMIN_PASSWORD_MAX_LENGTH,
      requireEmailVerification: true,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword({ user, url }) {
        sendInBackground(() => mail.sendPasswordReset(user.email, url));
        return Promise.resolve();
      },
    },
    emailVerification: {
      sendVerificationEmail({ user, url }) {
        sendInBackground(() => mail.sendVerification(user.email, url));
        return Promise.resolve();
      },
      expiresIn: 86400, // 24 hours link expiration
    },
    user: {
      additionalFields: {
        role: {
          type: 'string',
          required: true,
          defaultValue: 'organiser',
          input: false,
        },
      },
    },
    rateLimit: { enabled: false },
    // Reset tokens are stored hashed, so a copy of the table cannot be used to reset a password.
    verification: { storeIdentifier: 'hashed' },
    // Drizzle's error text holds the query's values (an address, a hash): log a fixed message and a code only.
    logger: {
      level: 'error',
      log(level, _message, ...args) {
        const code = args.map(safeDbErrorCode).find((c) => c !== 'UNKNOWN') ?? 'UNKNOWN';
        logger.error('Better Auth reported an error', { level, code });
      },
    },
    advanced: {
      disableOriginCheck: false,
      useSecureCookies: secure,
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax', secure },
      ipAddress: { ipAddressHeaders: ['cf-connecting-ip', 'x-forwarded-for'] },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        // ctx.request exists only for requests that came in through the HTTP handler.
        if (ctx.request && ctx.path.startsWith('/sign-up')) {
          throw new APIError('FORBIDDEN', { code: 'SIGN_UP_DISABLED', message: 'SIGN_UP_DISABLED' });
        }
      }),
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
