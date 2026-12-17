import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { eq, lt } from 'drizzle-orm';
import type { Context } from 'hono';
import { getCookie } from 'hono/cookie';
import { serialize } from 'hono/utils/cookie';
import type { Db } from './db.js';
import type { Logger } from './logger.js';
import { rateLimits } from '../modules/rate-limit/schema.js';
import { createRateLimitService } from '../modules/rate-limit/service.js';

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
}

export interface DeviceAttempt {
  /** Set when this browser is over its own limit: answer 429 and do not check the secret. */
  refused?: { retryAfterSeconds: number };
  /**
   * Call once with the answer of the secret check. After a success (status below 400) it clears
   * the counter and returns the answer with the device cookie set; otherwise it returns it as is.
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

const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60;

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function createDeviceLimiter(options: DeviceLimiterOptions): DeviceLimiter {
  const { db, scope, secret, clientAddress, logger } = options;
  const max = options.max ?? 10;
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

  async function clear(key: string): Promise<void> {
    await db.delete(rateLimits).where(eq(rateLimits.key, key));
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
      const deviceId = readDeviceId(c, subjectHash);

      if (deviceId) {
        const key = `dev:${scope}:${subjectHash}:${deviceId}`;
        const result = await service.hit(db, key, max, windowMs);
        if (!result.allowed) {
          return { refused: { retryAfterSeconds: result.retryAfterSeconds }, finish: async (response) => response };
        }
        return {
          async finish(response) {
            if (response.status >= 400) {
              return response;
            }
            await clear(key);
            return withCookie(response, subjectHash, deviceId);
          },
        };
      }

      const key = `addr:${scope}:${subjectHash}:${clientAddress(c)}`;
      const result = await service.hit(db, key, max, windowMs);
      if (!result.allowed) {
        if (result.count === max + 1) {
          logger?.warn('Repeated wrong secrets from one address; answers are slowed down', { scope, count: result.count });
        }
        await slowDown();
      }
      return {
        async finish(response) {
          if (response.status >= 400) {
            return response;
          }
          await clear(key);
          return withCookie(response, subjectHash, randomBytes(16).toString('hex'));
        },
      };
    },
  };
}
