import { Hono } from 'hono';
import { z } from 'zod';
import { scrypt, timingSafeEqual, createHmac } from 'crypto';
import { promisify } from 'util';
import type { Db } from '../../lib/db.js';
import { getOrCreateTournament } from '../tournament/service.js';
import { setAppCookie, clearAppCookie } from '../../lib/cookies.js';
import { ERROR_CODES, errorResponse } from '../../lib/errors.js';
import { validateRequest, validBody } from '../../lib/validator.js';
import { createRefereeMatchRoutes } from './routes.js';
import { getRefereeCookieSecret } from '../../lib/env.js';
import { createDeviceLimiter, Gate } from '../../lib/device-limit.js';
import { createLogger } from '../../lib/logger.js';
import { getClientIp } from '../rate-limit/service.js';
import { DEVICE_ID_HEADER } from './device-id.js';
import type { Context, MiddlewareHandler } from 'hono';
import { routeTournament, scopePublicToTournament, TOURNAMENT_PARAM } from '../../lib/tournament-scope.js';
import type { tournaments } from '../tournament/schema.js';
import { REFEREE_COOKIE_NAME } from './session-cookie.js';
import { replaceBuffetSession } from '../buffet/service.js';

/**
 * The tournament a referee request is about (SCO-001 item 6, #1029): the route's under
 * `/api/referee/t/:tournamentId/…` (an unknown id is answered 404 before this runs), else, on the old
 * fixed mount, the current one.
 */
async function refereeTournament(c: Context, db: Db): Promise<typeof tournaments.$inferSelect> {
  return routeTournament(c) ?? (await getOrCreateTournament(db));
}

const scryptAsync = promisify(scrypt);

const pinSigninSchema = z.object({
  pin: z.string().min(1, 'PIN is required'),
});

const COOKIE_NAME = REFEREE_COOKIE_NAME;

function signCookieValue(value: string): string {
  const hmac = createHmac('sha256', getRefereeCookieSecret()).update(value).digest('hex');
  return `${value}.${hmac}`;
}

function unsignCookieValue(signedValue: string): string | null {
  const lastDot = signedValue.lastIndexOf('.');
  if (lastDot === -1) return null;
  const value = signedValue.slice(0, lastDot);
  const signature = signedValue.slice(lastDot + 1);
  const expectedHmac = createHmac('sha256', getRefereeCookieSecret()).update(value).digest('hex');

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
  /**
   * The tournament the PIN was entered for (SCO-001 item 6). A cookie signed before #1029 has none: it is
   * read as the current tournament's, which was the only one it could be for.
   */
  tournament: string;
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
      const sessionData = JSON.parse(unsignedRaw) as Partial<RefereeSessionData>;
      if (
        typeof sessionData.pinVersion !== 'number' ||
        typeof sessionData.exp !== 'number' ||
        (sessionData.tournament !== undefined && typeof sessionData.tournament !== 'string')
      ) {
        clearAppCookie(c, COOKIE_NAME);
        return errorResponse(c, 401, ERROR_CODES.UNAUTHORIZED);
      }

      if (Date.now() > sessionData.exp) {
        clearAppCookie(c, COOKIE_NAME);
        return errorResponse(c, 401, ERROR_CODES.UNAUTHORIZED);
      }

      const tournament = await refereeTournament(c, db);
      const sessionTournament = sessionData.tournament ?? (await getOrCreateTournament(db)).id;
      if (sessionTournament !== tournament.id) {
        // Signed in to another tournament: back to this one's PIN screen. The cookie stays, it is still good there.
        return errorResponse(c, 401, ERROR_CODES.UNAUTHORIZED);
      }
      // Only this tournament's PIN version counts: a PIN change elsewhere signs nobody out here (SCO-001 item 6).
      if (sessionData.pinVersion !== tournament.pinVersion) {
        clearAppCookie(c, COOKIE_NAME);
        return errorResponse(c, 401, ERROR_CODES.UNAUTHORIZED);
      }

      c.set('refereeSession', { tournament: tournament.id, pinVersion: sessionData.pinVersion, exp: sessionData.exp });
      return next();
    } catch {
      clearAppCookie(c, COOKIE_NAME);
      return errorResponse(c, 401, ERROR_CODES.UNAUTHORIZED);
    }
  };
}

/** The PIN's own gate for queued checks, so that guessing PINs never delays an admin sign-in. */
const pinCheckGate = new Gate(2, 50);

/**
 * Wrong PINs are counted per device, never per address (SCO-001 AC3, PLT-004; owner's decision on #708).
 * A phone is told apart by its signed device cookie and by the id header it sends (the cookie is given at
 * its first wrong answer). 5 wrong tries in 10 minutes refuse that phone (429) until 10 minutes after its
 * first. The shared venue address is never locked: after 100 tries in 10 minutes, tries without the device
 * cookie wait in a queue (one at a time per address, 1.5 to 2 s each; 503 SERVER_BUSY when it is full) and a
 * log line is written. The PIN version is part of the counted subject.
 */
export function createRefereeAuthRoutes(db: Db, options: { slowDownMs?: number } = {}) {
  const limiter = createDeviceLimiter({
    db,
    scope: 'referee',
    secret: getRefereeCookieSecret(),
    clientAddress: getClientIp,
    logger: createLogger(),
    max: 5,
    windowMs: 10 * 60 * 1000,
    deviceHeader: DEVICE_ID_HEADER,
    addressMax: 100,
    countAddressAlways: true,
    issueCookieOnFailure: true,
    checkGate: pinCheckGate,
    // Tests pass a short wait; the default is the 1.5 to 2 s of SCO-001 AC3.
    slowDownMs: options.slowDownMs,
  });

  // The sign-in, sign-out, session and match routes; mounted twice below, once per tournament and once on the
  // old fixed mount (the current tournament), so each mount gets its own copy.
  const refereeRoutes = () => {
    // Protected referee sub-router requiring valid session & matching pinVersion (SCO-001 AC1, AC2)
    const protectedRouter = new Hono<{ Variables: { refereeSession: RefereeSessionData } }>()
      .use('*', createRefereeAuthMiddleware(db))
      .get('/session', (c) => {
        const session = c.get('refereeSession');
        return c.json({ success: true, session });
      })
      .route('/matches', createRefereeMatchRoutes(db));

    // Chained, so the route types reach the Hono RPC client (PLT-001 AC5).
    return new Hono()
      .post('/signin', validateRequest({ body: pinSigninSchema }), async (c) => {
        // Count first, then check the PIN (SCO-001 AC3, PLT-004). The PIN has no account: one constant subject per
        // tournament. The tournament and its PIN version are part of the subject, so a device's old counter does not
        // carry over after a PIN change, and wrong tries at one tournament do not lock its PIN screen at another.
        const tournament = await refereeTournament(c, db);
        const attempt = await limiter.begin(c, `pin:${tournament.id}:v${tournament.pinVersion}`);
        if (attempt.busy) {
          // Not a lock: the queue for an address that guesses is full or slow, and the next try may work.
          c.header('Retry-After', String(attempt.busy.retryAfterSeconds));
          return c.json({ code: ERROR_CODES.SERVER_BUSY }, 503);
        }
        if (attempt.refused) {
          const seconds = String(attempt.refused.retryAfterSeconds);
          c.header('Retry-After', seconds);
          c.header('X-Retry-After', seconds);
          return c.json({ code: ERROR_CODES.RATE_LIMITED, retryAfter: attempt.refused.retryAfterSeconds }, 429);
        }

        let isValid: boolean;
        try {
          // The validated body (#1191): checked before the attempt is counted, so a missing or empty PIN is a 400.
          const { pin } = validBody(c, pinSigninSchema);
          // Only this tournament's PIN (SCO-001 item 6).
          isValid = await verifyPin(tournament.refereePinHash, pin);
        } catch (err) {
          attempt.release();
          throw err;
        }

        if (!isValid) {
          return attempt.finish(errorResponse(c, 401, ERROR_CODES.UNAUTHORIZED));
        }

        // The cookie names its tournament (SCO-001 item 6); signing in to another tournament replaces it.
        const payload: RefereeSessionData = {
          tournament: tournament.id,
          pinVersion: tournament.pinVersion,
          exp: Date.now() + 12 * 60 * 60 * 1000, // 12 hours
        };
        const signedPayload = signCookieValue(JSON.stringify(payload));

        // BUF-011 items 1 and 2: the PIN is accepted, so a buffet session in this browser is replaced.
        replaceBuffetSession(c);
        setAppCookie(c, COOKIE_NAME, signedPayload, {
          maxAge: 12 * 60 * 60, // 12 hours
        });

        return attempt.finish(c.json({ success: true, pinVersion: tournament.pinVersion }));
      })
      .post('/signout', async (c) => {
        clearAppCookie(c, COOKIE_NAME);
        return c.json({ success: true });
      })
      .route('/', protectedRouter);
  };

  // `/api/referee/t/:tournamentId/…` (#1029) first: an unknown tournament is 404 before any PIN or cookie check.
  const router = new Hono()
    .route(
      `/t/:${TOURNAMENT_PARAM}`,
      new Hono().use('*', scopePublicToTournament(db)).route('/', refereeRoutes()),
    )
    .route('/', refereeRoutes());

  return router;
}
