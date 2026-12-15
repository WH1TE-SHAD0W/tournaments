import { Hono } from 'hono';
import { z } from 'zod';
import { scrypt, timingSafeEqual } from 'crypto';
import { promisify } from 'util';
import type { Db } from '../../lib/db.js';
import { getOrCreateTournament } from '../tournament/service.js';
import { setAppCookie, clearAppCookie } from '../../lib/cookies.js';
import { ERROR_CODES, errorResponse } from '../../lib/errors.js';

const scryptAsync = promisify(scrypt);

const pinSigninSchema = z.object({
  pin: z.string().min(1, 'PIN is required'),
});

const failedAttempts = new Map<string, { count: number; firstAttemptTime: number }>();
const ATTEMPT_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const MAX_FAILED_ATTEMPTS = 5;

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

export function createRefereeAuthRoutes(db: Db) {
  const router = new Hono();

  router.post('/signin', async (c) => {
    const clientIp = c.req.header('x-forwarded-for') || c.req.header('cf-connecting-ip') || 'local-client';
    const now = Date.now();

    const record = failedAttempts.get(clientIp);
    if (record) {
      if (now - record.firstAttemptTime > ATTEMPT_WINDOW_MS) {
        failedAttempts.delete(clientIp);
      } else if (record.count >= MAX_FAILED_ATTEMPTS) {
        return errorResponse(c, 429, ERROR_CODES.RATE_LIMIT_EXCEEDED);
      }
    }

    const body = await c.req.json().catch(() => null);
    const parsed = pinSigninSchema.safeParse(body);
    if (!parsed.success) {
      return errorResponse(c, 400, ERROR_CODES.VALIDATION_ERROR);
    }

    const tournament = await getOrCreateTournament(db);
    const isValid = await verifyPin(tournament.refereePinHash, parsed.data.pin);

    if (!isValid) {
      const currentRecord = failedAttempts.get(clientIp);
      if (!currentRecord || now - currentRecord.firstAttemptTime > ATTEMPT_WINDOW_MS) {
        failedAttempts.set(clientIp, { count: 1, firstAttemptTime: now });
      } else {
        currentRecord.count += 1;
      }
      return errorResponse(c, 401, ERROR_CODES.UNAUTHORIZED);
    }

    failedAttempts.delete(clientIp);

    const cookieValue = JSON.stringify({ pinVersion: tournament.pinVersion });
    setAppCookie(c, 'referee_session', cookieValue, {
      maxAge: 12 * 60 * 60, // 12 hours
    });

    return c.json({ success: true, pinVersion: tournament.pinVersion });
  });

  router.post('/signout', async (c) => {
    clearAppCookie(c, 'referee_session');
    return c.json({ success: true });
  });

  return router;
}

export function createRefereeAuthMiddleware(db: Db) {
  return async (c: { req: { header: (name: string) => string | undefined }; set: (key: string, value: unknown) => void }, next: () => Promise<unknown>) => {
    const cookieHeader = c.req.header('cookie');
    if (!cookieHeader) {
      return errorResponse(c, 401, ERROR_CODES.UNAUTHORIZED);
    }

    const cookies = Object.fromEntries(
      cookieHeader.split(';').map((cookie: string) => {
        const [name, ...rest] = cookie.trim().split('=');
        return [name, decodeURIComponent(rest.join('='))];
      })
    );

    const sessionRaw = cookies['referee_session'];
    if (!sessionRaw) {
      return errorResponse(c, 401, ERROR_CODES.UNAUTHORIZED);
    }

    try {
      const sessionData = JSON.parse(sessionRaw);
      const tournament = await getOrCreateTournament(db);

      if (!sessionData.pinVersion || sessionData.pinVersion !== tournament.pinVersion) {
        clearAppCookie(c, 'referee_session');
        return errorResponse(c, 401, ERROR_CODES.UNAUTHORIZED);
      }

      c.set('refereeSession', sessionData);
      return next();
    } catch {
      return errorResponse(c, 401, ERROR_CODES.UNAUTHORIZED);
    }
  };
}
