import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { eq, lt } from 'drizzle-orm';
import type { Context } from 'hono';
import { getCookie } from 'hono/cookie';
import { serialize } from 'hono/utils/cookie';
import type { Db } from './db.js';
import type { Logger } from './logger.js';
import { rateLimits } from '../modules/rate-limit/schema.js';
import { createRateLimitService } from '../modules/rate-limit/service.js';

const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60;

/**
 * Limit for wrong secrets (an admin password, the referee PIN) that cannot lock anybody out
 * through a shared address, such as the venue Wi-Fi where everybody has one IP (decision on #708).
 *
 * - A browser that signed in successfully before carries a signed, HttpOnly, Secure, SameSite=Lax
 *   cookie with a random device id bound to that account. That browser has its own counter
 *   (`max` wrong tries per `windowMs`), and only that browser is ever refused.
 * - A browser without the cookie is never refused. After `max` failures for that account and
 *   address its answers come `slowDownMs` slower (a sleep, no database connection held, at most
 *   `maxSlowWaiters` sleeping at once) and one log line with a count and no account is written.
 * - Every try is counted first with one atomic upsert, then the secret is checked, and the counter
 *   is cleared after a success. A correct secret always works for a browser without the cookie.
 * - Options let the referee PIN use it too: a phone-chosen id header as a second key, a cookie given
 *   at the first wrong answer, and an address counter over all tries (see `DeviceLimiterOptions`).
 */
export interface DeviceLimiterOptions {
  db: Db;
  /** Separates counters and cookies of different uses, e.g. `admin` or `referee`. */
  scope: string;
  /** Secret for signing the device cookie (BETTER_AUTH_SECRET or REFEREE_COOKIE_SECRET). */
  secret: string;
  /** The client's address (the same function the rest of the app uses). */
  clientAddress: (c: Context) => string;
  logger?: Pick<Logger, 'warn'>;
  max?: number;
  windowMs?: number;
  slowDownMs?: number;
  maxSlowWaiters?: number;
  /**
   * Name of a request header with an id the client chose (the phone's own device id). It is a
   * second key: its counter is kept and enforced like the cookie's. A client can change it at will,
   * so it only helps an honest phone; whoever drops it is treated as having no identity.
   */
  deviceHeader?: string;
  /** Tries per window before answers from one address are slowed (default `max`). */
  addressMax?: number;
  /** Count every try against the address, not only those without an identity (the PIN: many phones share one). */
  countAddressAlways?: boolean;
  /**
   * After a wrong answer from a browser without the cookie, give it one and count that try for it, so that
   * an honest first-time phone is held to `max` tries too.
   */
  issueCookieOnFailure?: boolean;
}

export interface DeviceAttempt {
  /** Set when this browser is over its own limit: answer 429 and do not check the secret. */
  refused?: { retryAfterSeconds: number };
  /**
   * Call once with the answer of the secret check. After a success (status below 400) it clears
   * the counters and returns the answer with the device cookie set; after a failure it returns the
   * answer as is (with a new cookie when `issueCookieOnFailure` applies).
   */
  finish(response: Response): Promise<Response>;
}

export interface DeviceLimiter {
  /** `subject` identifies the account (an email address, or a constant for the PIN). */
  begin(c: Context, subject: string): Promise<DeviceAttempt>;
}

/**
 * Removes counters whose window ended more than a day ago (every window used by the app is
 * shorter). Cheap: one delete on the `window_start` index, run for about 1 in 100 attempts.
 */
export async function purgeOldRateLimits(db: Db): Promise<void> {
  await db.delete(rateLimits).where(lt(rateLimits.windowStart, new Date(Date.now() - 24 * 60 * 60 * 1000)));
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function createDeviceLimiter(options: DeviceLimiterOptions): DeviceLimiter {
  const { db, scope, secret, clientAddress, logger, deviceHeader } = options;
  const max = options.max ?? 10;
  const addressMax = options.addressMax ?? max;
  const windowMs = options.windowMs ?? 5 * 60 * 1000;
  const slowDownMs = options.slowDownMs ?? 1500;
  const maxSlowWaiters = options.maxSlowWaiters ?? 20;
  const service = createRateLimitService();
  let waiting = 0;

  const sign = (subjectHash: string, id: string) =>
    createHmac('sha256', secret).update(`${scope}|${subjectHash}|${id}`).digest('base64url');

  const cookieName = (subjectHash: string) => `rally-dev-${scope}-${subjectHash.slice(0, 12)}`;

  function readDeviceId(c: Context, subjectHash: string): string | undefined {
    const raw = getCookie(c, cookieName(subjectHash));
    if (!raw) {
      return undefined;
    }
    const [id, signature] = raw.split('.');
    if (!id || !signature || !/^[0-9a-f]{32}$/.test(id)) {
      return undefined;
    }
    const expected = Buffer.from(sign(subjectHash, id));
    const given = Buffer.from(signature);
    return given.length === expected.length && timingSafeEqual(given, expected) ? id : undefined;
  }

  function readHeaderId(c: Context): string | undefined {
    const raw = deviceHeader ? c.req.header(deviceHeader)?.trim() : undefined;
    return raw && raw.length <= 100 ? raw : undefined;
  }

  function withCookie(response: Response, subjectHash: string, id: string): Response {
    const copy = new Response(response.body, response);
    copy.headers.append(
      'Set-Cookie',
      serialize(cookieName(subjectHash), `${id}.${sign(subjectHash, id)}`, {
        path: '/',
        httpOnly: true,
        secure: true,
        sameSite: 'Lax',
        maxAge: ONE_YEAR_SECONDS,
      }),
    );
    return copy;
  }

  async function clear(keys: string[]): Promise<void> {
    for (const key of keys) {
      await db.delete(rateLimits).where(eq(rateLimits.key, key));
    }
  }

  async function slowDown(): Promise<void> {
    if (waiting >= maxSlowWaiters) {
      return;
    }
    waiting += 1;
    try {
      await new Promise((resolve) => setTimeout(resolve, slowDownMs + Math.floor(Math.random() * 500)));
    } finally {
      waiting -= 1;
    }
  }

  return {
    async begin(c, subject) {
      if (Math.random() < 0.01) {
        void purgeOldRateLimits(db).catch(() => undefined);
      }
      const subjectHash = sha256(subject);
      const cookieId = readDeviceId(c, subjectHash);
      const headerId = readHeaderId(c);

      // Count first (one atomic upsert per key), then the secret is checked by the caller.
      const deviceKeys: string[] = [];
      if (cookieId) deviceKeys.push(`dev:${scope}:${subjectHash}:${cookieId}`);
      if (headerId) deviceKeys.push(`dev:${scope}:${subjectHash}:h:${sha256(headerId)}`);
      let retryAfterSeconds = 0;
      for (const key of deviceKeys) {
        const result = await service.hit(db, key, max, windowMs);
        if (!result.allowed) {
          retryAfterSeconds = Math.max(retryAfterSeconds, result.retryAfterSeconds);
        }
      }
      if (retryAfterSeconds > 0) {
        return { refused: { retryAfterSeconds }, finish: async (response) => response };
      }

      // The address: only slower answers and one log line, never a refusal.
      const addressKey = `addr:${scope}:${subjectHash}:${clientAddress(c)}`;
      let addressOver = false;
      const countAddress = deviceKeys.length === 0 || options.countAddressAlways === true;
      if (countAddress) {
        const result = await service.hit(db, addressKey, addressMax, windowMs);
        if (!result.allowed) {
          addressOver = true;
          if (result.count === addressMax + 1) {
            logger?.warn('Repeated wrong secrets from one address; answers are slowed down', { scope, count: result.count });
          }
          await slowDown();
        }
      }

      return {
        async finish(response) {
          if (response.status < 400) {
            const keys = [...deviceKeys];
            if (!options.countAddressAlways) keys.push(addressKey);
            await clear(keys);
            return withCookie(response, subjectHash, cookieId ?? randomBytes(16).toString('hex'));
          }
          // A wrong answer from a browser without the cookie: give it one and count this try for it,
          // unless the address is already over its limit (then nothing is stored per try).
          if (options.issueCookieOnFailure && !cookieId && !addressOver) {
            const id = randomBytes(16).toString('hex');
            await service.hit(db, `dev:${scope}:${subjectHash}:${id}`, max, windowMs);
            return withCookie(response, subjectHash, id);
          }
          return response;
        },
      };
    },
  };
}
