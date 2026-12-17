import { eq, sql } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';
import type { Db } from '../../lib/db.js';
import { rateLimits } from './schema.js';

export interface RateLimitOptions {
  /** Maximum allowed requests within the window (default: 10). */
  max?: number;
  /** Window duration in milliseconds (default: 10 minutes = 600,000 ms). */
  windowMs?: number;
  /** Key generator function (defaults to Cloudflare CF-Connecting-IP or x-forwarded-for or socket IP). */
  keyGenerator?: (c: Context) => string;
}

export interface RateLimitService {
  hit(
    db: Db,
    key: string,
    max: number,
    windowMs: number
  ): Promise<{ allowed: boolean; count: number; retryAfterSeconds: number }>;
  check(
    db: Db,
    key: string,
    max: number,
    windowMs: number
  ): Promise<{ allowed: boolean; count: number; retryAfterSeconds: number }>;
}

export function createRateLimitService(): RateLimitService {
  return {
    async hit(db, key, max, windowMs) {
      const now = new Date();
      const windowStartThreshold = new Date(now.getTime() - windowMs);

      const res = await db.transaction(async (tx) => {
        const existing = await tx
          .select()
          .from(rateLimits)
          .where(eq(rateLimits.key, key))
          .limit(1);

        if (existing.length === 0) {
          await tx.insert(rateLimits).values({
            key,
            count: 1,
            windowStart: now,
          });
          return { count: 1, windowStart: now };
        }

        const record = existing[0];
        const recordWindowStart = new Date(record.windowStart);

        if (recordWindowStart < windowStartThreshold) {
          // Window expired, reset window
          await tx
            .update(rateLimits)
            .set({
              count: 1,
              windowStart: now,
            })
            .where(eq(rateLimits.key, key));
          return { count: 1, windowStart: now };
        }

        // Within window, increment count
        const updated = await tx
          .update(rateLimits)
          .set({
            count: sql`${rateLimits.count} + 1`,
          })
          .where(eq(rateLimits.key, key))
          .returning({ count: rateLimits.count });

        return { count: updated[0].count, windowStart: recordWindowStart };
      });

      const allowed = res.count <= max;
      let retryAfterSeconds = 0;

      if (!allowed) {
        const resetTime = res.windowStart.getTime() + windowMs;
        retryAfterSeconds = Math.max(1, Math.ceil((resetTime - now.getTime()) / 1000));
      }

      return {
        allowed,
        count: res.count,
        retryAfterSeconds,
      };
    },

    async check(db, key, max, windowMs) {
      const now = new Date();
      const windowStartThreshold = new Date(now.getTime() - windowMs);

      const existing = await db
        .select()
        .from(rateLimits)
        .where(eq(rateLimits.key, key))
        .limit(1);

      if (existing.length === 0) {
        return { allowed: true, count: 0, retryAfterSeconds: 0 };
      }

      const record = existing[0];
      const recordWindowStart = new Date(record.windowStart);

      if (recordWindowStart < windowStartThreshold) {
        return { allowed: true, count: 0, retryAfterSeconds: 0 };
      }

      const allowed = record.count < max;
      let retryAfterSeconds = 0;

      if (!allowed) {
        const resetTime = recordWindowStart.getTime() + windowMs;
        retryAfterSeconds = Math.max(1, Math.ceil((resetTime - now.getTime()) / 1000));
      }

      return {
        allowed,
        count: record.count,
        retryAfterSeconds,
      };
    },
  };
}

/**
 * The visitor's address from the proxy headers: Cloudflare's header (only behind the tunnel / a proxy),
 * else the first `x-forwarded-for` entry. Shared by the rate limits and the live hub's socket caps.
 */
export function clientAddressFromHeaders(header: (name: string) => string | undefined): string | undefined {
  const cfIp = header('cf-connecting-ip')?.trim();
  if (cfIp) {
    return cfIp;
  }
  const forwarded = header('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return undefined;
}

export function getClientIp(c: Context): string {
  return clientAddressFromHeaders((name) => c.req.header(name)) ?? '127.0.0.1';
}

export function createRateLimitMiddleware(db: Db, options: RateLimitOptions = {}): MiddlewareHandler {
  const max = options.max ?? 10;
  const windowMs = options.windowMs ?? 10 * 60 * 1000; // 10 minutes
  const keyGen = options.keyGenerator ?? getClientIp;
  const service = createRateLimitService();

  return async (c: Context, next) => {
    const identifier = keyGen(c);
    const key = `ratelimit:${identifier}`;

    const result = await service.hit(db, key, max, windowMs);

    c.header('X-RateLimit-Limit', String(max));
    c.header('X-RateLimit-Remaining', String(Math.max(0, max - result.count)));

    if (!result.allowed) {
      c.header('Retry-After', String(result.retryAfterSeconds));
      return c.json(
        {
          code: 'RATE_LIMITED',
          retryAfter: result.retryAfterSeconds,
        },
        429
      );
    }

    await next();
  };
}
