import { AsyncLocalStorage } from 'node:async_hooks';
import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import type { Db } from '../../lib/db.js';
import * as schema from '../../db/schema.js';
import { ADMIN_PASSWORD_MAX_LENGTH, ADMIN_PASSWORD_MIN_LENGTH } from '../../lib/env.js';
import { safeDbErrorCode } from './credentials.js';
import { classifyDbError } from '../../lib/errors.js';
import { createLogger } from '../../lib/logger.js';
import { sendVerificationEmailSlovak, sendPasswordResetSlovak } from '../../lib/mailer.js';
import { auditService } from '../audit/service.js';

const logger = createLogger();

/** The errors Better Auth logged while it handled one request: it answers most of them itself, without the cause. */
const loggedErrors = new AsyncLocalStorage<unknown[]>();

/** Drizzle's error text holds the query's values (an address, a hash): log a fixed message and a code only. */
function logAuthError(level: string, errors: unknown[]): void {
  const code = errors.map(safeDbErrorCode).find((c) => c !== 'UNKNOWN') ?? 'UNKNOWN';
  logger.error('Better Auth reported an error', { level, code });
}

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
 * Better Auth for the console sign-in (ADM-001), on the app's own database instance.
 * - Stored in Postgres via the Drizzle adapter; email and password only.
 * - Organisers sign up with `/sign-up/email` (ADM-009); `routes.ts` limits, checks and trims the
 *   request first. Any other sign-up path that arrives over HTTP is refused by the hook below.
 *   A new account is an `organiser`, `pending` until a platform admin approves it; neither field
 *   can be set by the request (`input: false`). The `.env` accounts come from seed.ts.
 * - A duplicate email gets Better Auth's generic answer (no account, no mail): with email
 *   verification required, it never says whether the email is registered (ADM-009 item 5).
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
    appName: 'Choppa',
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
      sendOnSignUp: true,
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
        approvalStatus: {
          type: 'string',
          required: true,
          defaultValue: 'pending',
          input: false,
        },
      },
    },
    databaseHooks: {
      user: {
        create: {
          // ADM-009 item 4: every sign-up over HTTP is audited by account id (no password, no token).
          // An account made by a server-side call (tests, fixtures) is not a sign-up.
          async after(created, ctx) {
            if (!ctx?.request) return;
            await auditService.record(db, {
              who: created.email,
              what: 'account.sign_up',
              after: { userId: created.id },
            });
          },
        },
      },
    },
    rateLimit: { enabled: false },
    // Reset tokens are stored hashed, so a copy of the table cannot be used to reset a password.
    verification: { storeIdentifier: 'hashed' },
    logger: {
      level: 'error',
      log(level, _message, ...args) {
        loggedErrors.getStore()?.push(...args.filter((arg) => arg instanceof Error));
        logAuthError(level, args);
      },
    },
    // To `handleAuthRequest`: Better Auth's router would print the raw error, with the query's values, to the log.
    onAPIError: { throw: true },
    advanced: {
      disableOriginCheck: false,
      useSecureCookies: secure,
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax', secure },
      ipAddress: { ipAddressHeaders: ['cf-connecting-ip', 'x-forwarded-for'] },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        // ctx.request exists only for requests that came in through the HTTP handler.
        if (ctx.request && ctx.path.startsWith('/sign-up') && ctx.path !== '/sign-up/email') {
          throw new APIError('FORBIDDEN', { code: 'SIGN_UP_DISABLED', message: 'SIGN_UP_DISABLED' });
        }
      }),
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;

/**
 * Better Auth's answer to one request, and the error behind it when something failed inside (PLT-006 item 5). An error
 * because the database is away comes first, as it explains the others. Use this, not `auth.handler`, which rejects with
 * the raw error.
 */
export async function handleAuthRequest(auth: Auth, request: Request): Promise<{ response: Response; error?: unknown }> {
  const errors: unknown[] = [];
  const response = await loggedErrors.run(errors, async () => {
    try {
      return await auth.handler(request);
    } catch (err) {
      errors.push(err);
      logAuthError('error', [err]);
      return new Response(null, { status: 500 });
    }
  });
  return { response, error: errors.find((err) => classifyDbError(err)) ?? errors[0] };
}
