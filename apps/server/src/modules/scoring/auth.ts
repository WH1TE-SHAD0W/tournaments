import { Hono } from 'hono';
import { z } from 'zod';
import { scrypt, timingSafeEqual, createHmac } from 'crypto';
import { promisify } from 'util';
import type { Db } from '../../lib/db.js';
import { getOrCreateTournament } from '../tournament/service.js';
import { setAppCookie, clearAppCookie } from '../../lib/cookies.js';
import { ERROR_CODES, errorResponse } from '../../lib/errors.js';
import { validateRequest } from '../../lib/validator.js';
import { createRefereeMatchRoutes } from './routes.js';
import { createRateLimitService, getClientIp } from '../rate-limit/service.js';
import type { Context, MiddlewareHandler } from 'hono';

const scryptAsync = promisify(scrypt);

const pinSigninSchema = z.object({
  pin: z.string().min(1, 'PIN is required'),
});

const COOKIE_NAME = 'referee_session';
const SIGNING_SECRET = process.env.BETTER_AUTH_SECRET || process.env.SESSION_SECRET || 'tournaments-referee-secret-key';
const rateLimitService = createRateLimitService();

function signCookieValue(value: string): string {
  const hmac = createHmac('sha256', SIGNING_SECRET).update(value).digest('hex');
  return `${value}.${hmac}`;
}

function unsignCookieValue(signedValue: string): string | null {
  const lastDot = signedValue.lastIndexOf('.');
  if (lastDot === -1) return null;
  const value = signedValue.slice(0, lastDot);
  const signature = signedValue.slice(lastDot + 1);
  const expectedHmac = createHmac('sha256', SIGNING_SECRET).update(value).digest('hex');

  try {
    const sigBuf = Buffer.from(signature, 'hex');
    const expectedBuf = Buffer.from(expectedHmac, 'hex');
    if (sigBuf.length !== expectedBuf.length || !timingSafeEqual(sigBuf, expectedBuf)) {
      return null;
    }
  } catch {
    return null;
  }
  return value;
}

export async function verifyPin(storedHash: string, candidatePin: string): Promise<boolean> {
  try {
    const [salt, keyHex] = storedHash.split(':');
    if (!salt || !keyHex) return false;
    const derivedKey = (await scryptAsync(candidatePin, salt, 64)) as Buffer;
    const storedBuffer = Buffer.from(keyHex, 'hex');
    if (derivedKey.length !== storedBuffer.length) return false;
    return timingSafeEqual(derivedKey, storedBuffer);
  } catch {
    return false;
  }
}

export interface RefereeSessionData {
  pinVersion: number;
  exp: number;
}

export function createRefereeAuthMiddleware(db: Db): MiddlewareHandler {
  return async (c: Context, next) => {
    const cookieHeader = c.req.header('cookie');
    if (!cookieHeader) {
      return errorResponse(c, 401, ERROR_CODES.UNAUTHORIZED);
    }

    let cookies: Record<string, string>;
    try {
      cookies = Object.fromEntries(
        cookieHeader.split(';').map((cookie: string) => {
          const [name, ...rest] = cookie.trim().split('=');
          const val = rest.join('=');
          return [name, val ? decodeURIComponent(val) : ''];
        })
      );
    } catch {
      clearAppCookie(c, COOKIE_NAME);
      return errorResponse(c, 401, ERROR_CODES.UNAUTHORIZED);
    }

    const signedRaw = cookies[COOKIE_NAME];
    if (!signedRaw) {
      return errorResponse(c, 401, ERROR_CODES.UNAUTHORIZED);
    }

    const unsignedRaw = unsignCookieValue(signedRaw);
    if (!unsignedRaw) {
      clearAppCookie(c, COOKIE_NAME);
      return errorResponse(c, 401, ERROR_CODES.UNAUTHORIZED);
    }

    try {
      const sessionData = JSON.parse(unsignedRaw) as RefereeSessionData;
      if (typeof sessionData.pinVersion !== 'number' || typeof sessionData.exp !== 'number') {
        clearAppCookie(c, COOKIE_NAME);
        return errorResponse(c, 401, ERROR_CODES.UNAUTHORIZED);
      }

      if (Date.now() > sessionData.exp) {
        clearAppCookie(c, COOKIE_NAME);
        return errorResponse(c, 401, ERROR_CODES.UNAUTHORIZED);
      }

      const tournament = await getOrCreateTournament(db);
      if (sessionData.pinVersion !== tournament.pinVersion) {
        clearAppCookie(c, COOKIE_NAME);
        return errorResponse(c, 401, ERROR_CODES.UNAUTHORIZED);
      }

      c.set('refereeSession', sessionData);
      return next();
    } catch {
      clearAppCookie(c, COOKIE_NAME);
      return errorResponse(c, 401, ERROR_CODES.UNAUTHORIZED);
    }
  };
}

export function createRefereeAuthRoutes(db: Db) {
  // Protected referee sub-router requiring valid session & matching pinVersion (SCO-001 AC1, AC2)
  const protectedRouter = new Hono<{ Variables: { refereeSession: RefereeSessionData } }>()
    .use('*', createRefereeAuthMiddleware(db))
    .get('/session', (c) => {
      const session = c.get('refereeSession');
      return c.json({ success: true, session });
    })
    .route('/matches', createRefereeMatchRoutes(db));

  // Chained, so the route types reach the Hono RPC client (PLT-001 AC5).
  const router = new Hono()
  .post('/signin', validateRequest({ body: pinSigninSchema }), async (c) => {
    const clientIp = getClientIp(c);
    const rateLimitKey = `pin-fail:${clientIp}`;
    const MAX_ATTEMPTS = 5;
    const WINDOW_MS = 10 * 60 * 1000; // 10 minutes

    // Pre-check rate limit status before verifying PIN (SCO-001 AC3, PLT-004)
    const checkResult = await rateLimitService.check(db, rateLimitKey, MAX_ATTEMPTS, WINDOW_MS);
    if (!checkResult.allowed) {
      c.header('Retry-After', String(checkResult.retryAfterSeconds));
      return c.json(
        {
          code: ERROR_CODES.RATE_LIMITED,
          retryAfter: checkResult.retryAfterSeconds,
        },
        429
      );
    }

    const body = await c.req.json();
    const tournament = await getOrCreateTournament(db);
    const isValid = await verifyPin(tournament.refereePinHash, body.pin);

    if (!isValid) {
      // Record failed attempt in Postgres rate limits table (SCO-001 AC3, PLT-004)
      const limitResult = await rateLimitService.hit(db, rateLimitKey, MAX_ATTEMPTS, WINDOW_MS);
      if (!limitResult.allowed) {
        c.header('Retry-After', String(limitResult.retryAfterSeconds));
        return c.json(
          {
            code: ERROR_CODES.RATE_LIMITED,
            retryAfter: limitResult.retryAfterSeconds,
          },
          429
        );
      }
      return errorResponse(c, 401, ERROR_CODES.UNAUTHORIZED);
    }

    const payload: RefereeSessionData = {
      pinVersion: tournament.pinVersion,
      exp: Date.now() + 12 * 60 * 60 * 1000, // 12 hours
    };
    const signedPayload = signCookieValue(JSON.stringify(payload));

    setAppCookie(c, COOKIE_NAME, signedPayload, {
      maxAge: 12 * 60 * 60, // 12 hours
    });

    return c.json({ success: true, pinVersion: tournament.pinVersion });
  })
  .post('/signout', async (c) => {
    clearAppCookie(c, COOKIE_NAME);
    return c.json({ success: true });
  })
  .route('/', protectedRouter);

  return router;
}
