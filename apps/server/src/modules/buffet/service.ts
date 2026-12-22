import { createHmac, timingSafeEqual } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';
import type { Db } from '../../lib/db.js';
import { clearAppCookie, getAppCookie, setAppCookie } from '../../lib/cookies.js';
import { getRefereeCookieSecret } from '../../lib/env.js';
import { AppError, ERROR_CODES, errorResponse } from '../../lib/errors.js';
import { emitServing } from '../../lib/events.js';
import { routeTournament } from '../../lib/tournament-scope.js';
import { auditService } from '../audit/service.js';
import { searchRealNameOrNickname } from '../registration/public-name.js';
import { players } from '../registration/schema.js';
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
 * A duplicate merge (REG-004) keeps one record: every serving of the removed record moves to the kept one, so no
 * confirmed serving is lost (BUF-003 item 5, one row per serving). Call it in the merge's transaction, before the
 * removed player is deleted.
 */
export async function moveRefreshment(tx: Db, tournamentId: string, removeId: string, keepId: string): Promise<void> {
  await tx
    .update(refreshments)
    .set({ playerId: keepId })
    .where(and(eq(refreshments.tournamentId, tournamentId), eq(refreshments.playerId, removeId)));
}

/**
 * BUF-003 item 3: deleting a player's data (PRV-004) deletes all their refreshments, also when the player's row stays
 * anonymised (the foreign key's cascade covers only a removed row). Call it in the deletion's transaction.
 */
export async function deleteRefreshments(tx: Db, playerId: string): Promise<void> {
  await tx.delete(refreshments).where(eq(refreshments.playerId, playerId));
}

/**
 * One row of the buffet table (BUF-004 item 1, BUF-007 item 2): the player's id, full name, nickname (null when none, REG-008) and servings only.
 * `receivedTimes` is every serving's time, oldest first (BUF-004 Default); `receivedAt` is the latest, or null.
 */
export interface BuffetPlayer {
  id: string;
  name: string;
  nickname: string | null;
  received: boolean;
  receivedAt: string | null;
  receivedTimes: string[];
}

const listedStatus = sql`${players.status} <> 'withdrawn'`;

/**
 * Every serving's time of the player, oldest first (ISO strings; `[]` when none). Used with the left join on the
 * player's refreshments and a `GROUP BY` on the player, so each player stays one row.
 */
const servingTimes = sql<string[]>`coalesce(array_agg(
  to_char(${refreshments.receivedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  order by ${refreshments.receivedAt}, ${refreshments.id}
) filter (where ${refreshments.id} is not null), '{}')`;
const servingsJoin = and(eq(refreshments.playerId, players.id), eq(refreshments.tournamentId, players.tournamentId));

function rowOf(row: { id: string; name: string; nickname: string | null; receivedTimes: string[] }): BuffetPlayer {
  const times = row.receivedTimes;
  return { id: row.id, name: row.name, nickname: row.nickname, received: times.length > 0, receivedAt: times.at(-1) ?? null, receivedTimes: times };
}

/**
 * BUF-004 items 1 to 3 and 5: every listed player of the tournament with all their serving times, in Slovak order
 * (`sk_sk_icu`); `query` matches the full name or the nickname ignoring diacritics and case (`unaccent`, I18N-006). Withdrawn
 * registrations are not listed. Nothing else about a player is read.
 */
export async function listBuffetPlayers(db: Db, tournamentId: string, query?: string): Promise<BuffetPlayer[]> {
  const term = query?.trim();
  const rows = await db
    .select({ id: players.id, name: players.name, nickname: players.nickname, receivedTimes: servingTimes })
    .from(players)
    .leftJoin(refreshments, servingsJoin)
    .where(and(eq(players.tournamentId, tournamentId), listedStatus, term ? searchRealNameOrNickname(players, term) : undefined))
    .groupBy(players.id)
    .orderBy(sql`${players.name} COLLATE "sk_sk_icu" ASC`, players.id);
  return rows.map(rowOf);
}

/** BUF-007 item 1: one listed player of the tournament, or null (a `404` for an id of another tournament or none). */
export async function getBuffetPlayer(db: Db, tournamentId: string, playerId: string): Promise<BuffetPlayer | null> {
  const [row] = await db
    .select({ id: players.id, name: players.name, nickname: players.nickname, receivedTimes: servingTimes })
    .from(players)
    .leftJoin(refreshments, servingsJoin)
    .where(and(eq(players.id, playerId), eq(players.tournamentId, tournamentId), listedStatus))
    .groupBy(players.id)
    .limit(1);
  return row ? rowOf(row) : null;
}

/** SPN-009 items 1 and 3: when the player's latest serving was received, or null; for the player's own page only. */
export async function getLatestServingAt(db: Db, tournamentId: string, playerId: string): Promise<string | null> {
  const [row] = await db
    .select({ receivedAt: refreshments.receivedAt })
    .from(refreshments)
    .where(and(eq(refreshments.tournamentId, tournamentId), eq(refreshments.playerId, playerId)))
    .orderBy(desc(refreshments.receivedAt))
    .limit(1);
  return row?.receivedAt.toISOString() ?? null;
}

/** Who did it, for the audit entry (BUF-002 item 4): the typed name and the device id, never the PIN. */
export function buffetActor(name: string, deviceId: string | null): string {
  return `buffet: ${name}${deviceId ? ` (${deviceId})` : ''}`;
}

/**
 * BUF-005 items 2, 3, 5 and 6: records another serving for the player, now; earlier servings stay and there is no
 * limit (BUF-003 items 1 and 2). The request id makes a repeat answer the first result (route, ADR 0006). Writes one
 * audit entry.
 */
export async function confirmRefreshment(db: Db, tournamentId: string, playerId: string, who: string): Promise<BuffetPlayer> {
  const player = await getBuffetPlayer(db, tournamentId, playerId);
  if (!player) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  const [inserted] = await db
    .insert(refreshments)
    .values({ tournamentId, playerId, receivedAt: new Date() })
    .returning({ receivedAt: refreshments.receivedAt });
  const receivedAt = inserted!.receivedAt.toISOString();
  await auditService.record(db, { who, what: 'buffet.confirm', playerId, tournamentId, after: { receivedAt } });
  // LIV-011 item 1: the player's own page learns of it at once, in this transaction.
  await emitServing(db, tournamentId, { player: playerId, latestServingAt: await getLatestServingAt(db, tournamentId, playerId) });
  return (await getBuffetPlayer(db, tournamentId, playerId))!;
}

/**
 * BUF-006 items 2 to 4: removes only the player's latest serving (newest `received_at`, one row on a tie); earlier
 * servings stay. A player with none is `404`. The audit entry keeps when the removed serving had been received.
 */
export async function undoRefreshment(db: Db, tournamentId: string, playerId: string, who: string): Promise<BuffetPlayer> {
  const player = await getBuffetPlayer(db, tournamentId, playerId);
  if (!player) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  const latest = db
    .select({ id: refreshments.id })
    .from(refreshments)
    .where(and(eq(refreshments.tournamentId, tournamentId), eq(refreshments.playerId, playerId)))
    .orderBy(desc(refreshments.receivedAt), desc(refreshments.id))
    .limit(1);
  const [removed] = await db
    .delete(refreshments)
    .where(eq(refreshments.id, sql`(${latest})`))
    .returning({ receivedAt: refreshments.receivedAt });
  if (!removed) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  await auditService.record(db, {
    who,
    what: 'buffet.undo',
    playerId,
    tournamentId,
    before: { receivedAt: removed.receivedAt.toISOString() },
  });
  // LIV-011 item 1: the latest serving that remains, or null, in this transaction.
  await emitServing(db, tournamentId, { player: playerId, latestServingAt: await getLatestServingAt(db, tournamentId, playerId) });
  return (await getBuffetPlayer(db, tournamentId, playerId))!;
}
