import { createHmac, timingSafeEqual } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';
import type { Db } from '../../lib/db.js';
import { clearAppCookie, getAppCookie, setAppCookie } from '../../lib/cookies.js';
import { getRefereeCookieSecret } from '../../lib/env.js';
import { ERROR_CODES, errorResponse } from '../../lib/errors.js';
import { routeTournament } from '../../lib/tournament-scope.js';
import { refreshments } from './schema.js';

/** BUF-002: the buffet session cookie. BUF-011: a buffet sign-in clears the referee cookie and the other way round. */
export const BUFFET_COOKIE_NAME = 'buffet_session';

/** BUF-002 item 1: a buffet session lasts 12 hours, as a referee session does (SCO-001). */
export const BUFFET_SESSION_MS = 12 * 60 * 60 * 1000;

/** What a signed buffet cookie holds. The name is the one the server typed at sign-in (BUF-002 item 4). */
export interface BuffetSessionData {
  tournament: string;
  pinVersion: number;
  name: string;
  exp: number;
}

/**
 * The cookie's signing key: derived from `REFEREE_COOKIE_SECRET` with its own label, so a referee cookie can never be
 * read as a buffet cookie or the other way round, and no new `.env` secret is needed.
 */
function signingKey(): Buffer {
  return createHmac('sha256', getRefereeCookieSecret()).update('tournaments/buffet-session-v1').digest();
}

function sign(value: string): string {
  return `${value}.${createHmac('sha256', signingKey()).update(value).digest('hex')}`;
}

function unsign(signed: string): string | null {
  const dot = signed.lastIndexOf('.');
  if (dot === -1) return null;
  const value = signed.slice(0, dot);
  const given = Buffer.from(signed.slice(dot + 1), 'hex');
  const expected = createHmac('sha256', signingKey()).update(value).digest();
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return value;
}

/** Sets the signed buffet cookie for one tournament (BUF-002 item 1). */
export function setBuffetSession(c: Context, data: BuffetSessionData): void {
  setAppCookie(c, BUFFET_COOKIE_NAME, sign(JSON.stringify(data)), { maxAge: BUFFET_SESSION_MS / 1000 });
}

/** Ends the buffet session in this browser (sign-out, or a referee sign-in replacing it, BUF-011). */
export function clearBuffetSession(c: Context): void {
  clearAppCookie(c, BUFFET_COOKIE_NAME);
}

/** BUF-011: a referee sign-in replaces a buffet session, if this browser holds one (no extra cookie otherwise). */
export function replaceBuffetSession(c: Context): void {
  if (getAppCookie(c, BUFFET_COOKIE_NAME) !== undefined) clearBuffetSession(c);
}

function readSession(c: Context): BuffetSessionData | 'invalid' | null {
  const raw = getAppCookie(c, BUFFET_COOKIE_NAME);
  if (!raw) return null;
  const value = unsign(raw);
  if (!value) return 'invalid';
  try {
    const data = JSON.parse(value) as Partial<BuffetSessionData>;
    if (
      typeof data.tournament !== 'string' ||
      typeof data.pinVersion !== 'number' ||
      typeof data.name !== 'string' ||
      typeof data.exp !== 'number'
    ) {
      return 'invalid';
    }
    return data as BuffetSessionData;
  } catch {
    return 'invalid';
  }
}

/**
 * Guards the buffet routes of one tournament (`/api/buffet/t/:tournamentId/…`, after the tournament is loaded). A
 * missing, forged, expired or old-version cookie is `401` (BUF-002 item 2); a cookie of another tournament is `401`
 * and kept, since it is still good there (item 5). The session is put on the context as `buffetSession`.
 */
export function createBuffetAuthMiddleware(): MiddlewareHandler {
  return async (c, next) => {
    const tournament = routeTournament(c);
    const session = readSession(c);
    if (!tournament || session === null) return errorResponse(c, 401, ERROR_CODES.UNAUTHORIZED);
    if (session === 'invalid' || Date.now() > session.exp) {
      clearBuffetSession(c);
      return errorResponse(c, 401, ERROR_CODES.UNAUTHORIZED);
    }
    if (session.tournament !== tournament.id) return errorResponse(c, 401, ERROR_CODES.UNAUTHORIZED);
    if (session.pinVersion !== tournament.buffetPinVersion) {
      clearBuffetSession(c);
      return errorResponse(c, 401, ERROR_CODES.UNAUTHORIZED);
    }
    c.set('buffetSession' as never, session as never);
    return next();
  };
}

/**
 * A duplicate merge (REG-004) keeps one record: the removed record's refreshment moves to the kept one unless the
 * kept one already has its own, so a confirmed meal is not lost and never counted twice (BUF-003 items 1 and 2).
 * Call it in the merge's transaction, before the removed player is deleted.
 */
export async function moveRefreshment(tx: Db, tournamentId: string, removeId: string, keepId: string): Promise<void> {
  const [kept] = await tx
    .select({ id: refreshments.id })
    .from(refreshments)
    .where(and(eq(refreshments.tournamentId, tournamentId), eq(refreshments.playerId, keepId)))
    .limit(1);
  if (kept) return;
  await tx
    .update(refreshments)
    .set({ playerId: keepId })
    .where(and(eq(refreshments.tournamentId, tournamentId), eq(refreshments.playerId, removeId)));
}

/**
 * BUF-003 item 3: deleting a player's data (PRV-004) deletes their refreshment, also when the player's row stays
 * anonymised (the foreign key's cascade covers only a removed row). Call it in the deletion's transaction.
 */
export async function deleteRefreshments(tx: Db, playerId: string): Promise<void> {
  await tx.delete(refreshments).where(eq(refreshments.playerId, playerId));
}
