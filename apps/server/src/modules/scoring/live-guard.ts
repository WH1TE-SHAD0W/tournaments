import { and, asc, eq, isNotNull, sql } from 'drizzle-orm';
import { createMatchScoreState, type BestOf, type MatchScoreState } from '@tournaments/rules';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import type { DbTransaction } from '../../lib/events.js';
import { MatchConflictError } from './match-version.js';
import { games } from './schema.js';
import { parseUndoHistory } from './undo-history.js';
import { MATCH_LOCK_TTL_MS, START_LOCK_TIMEOUT_MS } from './lock-constants.js';

export interface LiveMatchRow {
  status: string;
  table_id: string | null;
  referee_name: string | null;
  lock_device_id: string | null;
  version: number;
  best_of: number;
  current_set: number;
  points_a: number;
  points_b: number;
  first_server: 'A' | 'B';
  /** A raw `tx.execute` returns timestamps as strings, not Date objects. */
  timeout_end: string | null;
  /** SCO-009 item 8: the player whose timeout runs ('A' or 'B'), or null. */
  timeout_player: 'A' | 'B' | null;
  last_tap_seq: number;
  undo_history: unknown;
}

/**
 * The new lock expiry, 2 minutes from now by the DATABASE's clock (SCO-004 AC1), so a referee phone or an app server
 * with a wrong clock cannot make a lock last too long or end too early. Every accepted live action (start, tap,
 * confirm set, takeover, undo) stores it. A finish clears the lock (lockDeviceId and lockExpiry set to null) instead.
 */
export function lockExpirySql() {
  return sql`clock_timestamp() + ${MATCH_LOCK_TTL_MS} * interval '1 millisecond'`;
}

export function isLockTimeout(err: unknown): boolean {
  for (let e = err as { code?: string; cause?: unknown } | undefined, i = 0; e && i < 4; e = e.cause as typeof e, i++) {
    if (e.code === '55P03') return true;
  }
  return false;
}

/** What every live mutation (tap, confirm set, undo, finish) sends to prove it may change the match. */
export interface LiveGuardInput {
  deviceId: string;
  version: number;
  seq: number;
}

/**
 * The shared start of every live mutation, inside the caller's transaction.
 *
 * Reads the match row and its live row in one statement, both locked (`FOR UPDATE OF m, l`). A finish takes the
 * tournament's queue lock BEFORE calling this (finish-match.ts; the order is in endMatchAtTable's doc comment); tap,
 * confirm set and undo take no queue lock. The finished sets are a second statement, read after the locks are held. The live row MUST be locked too: a joined row that is not locked is read from
 * the statement's old snapshot, so a second writer that waited for the match row would still see the previous
 * `last_tap_seq` and apply the same change again.
 *
 * Checks, in this order, each a 409 with the current state: the match is `in_play` (INVALID_STATE); this device
 * holds the lock (MATCH_LOCKED; an expired lock still held by the same device is renewed, another device must
 * take over, SCO-004); the version equals the match's (STALE_VERSION); `seq` is the next one, `lastTapSeq + 1`
 * (CONFLICT; an old or repeated seq with a new request id lands here too). Returns the row and the rules state.
 */
export async function loadLiveMatch(
  tx: DbTransaction,
  matchId: string,
  input: LiveGuardInput,
): Promise<{ m: LiveMatchRow; before: MatchScoreState; tableId: string }> {
  await tx.execute(sql`SELECT set_config('lock_timeout', ${`${START_LOCK_TIMEOUT_MS}ms`}, true)`);
  const read = await tx.execute(sql`
    select m.status, m.table_id, m.referee_name, m.lock_device_id, m.version, m.best_of,
           l.current_set, l.points_a, l.points_b, l.first_server, l.timeout_end, l.timeout_player,
           l.last_tap_seq, l.undo_history
    from matches m join live_match_states l on l.match_id = m.id
    where m.id = ${matchId} for update of m, l`);
  const m = read.rows[0] as unknown as LiveMatchRow | undefined;
  if (!m) {
    // No row: unknown match (404) or a match without a live row, i.e. not started (409).
    const known = await tx.execute(sql`select 1 from matches where id = ${matchId}`);
    if (known.rows.length === 0) throw new AppError(404, ERROR_CODES.NOT_FOUND);
    throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);
  }
  if (m.status !== 'in_play' || !m.table_id) throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);
  if (m.lock_device_id !== input.deviceId) throw new MatchConflictError(matchId, ERROR_CODES.MATCH_LOCKED);
  if (m.version !== input.version) throw new MatchConflictError(matchId, ERROR_CODES.STALE_VERSION);
  if (m.best_of !== 3 && m.best_of !== 5 && m.best_of !== 7) throw new MatchConflictError(matchId, ERROR_CODES.INVALID_STATE);
  if (input.seq !== m.last_tap_seq + 1) throw new MatchConflictError(matchId, ERROR_CODES.CONFLICT);

  // The finished sets are read in a second statement, after the locks above are held, so they cannot be stale.
  const done = await tx
    .select({ a: games.pointsA, b: games.pointsB })
    .from(games)
    .where(and(eq(games.matchId, matchId), isNotNull(games.endedAt)))
    .orderBy(asc(games.index));
  const history = parseUndoHistory(m.undo_history);
  const base = createMatchScoreState(m.best_of as BestOf, m.first_server === 'A' ? 1 : 2);
  const before: MatchScoreState = {
    ...base,
    sets: done.map((g) => ({ player1Points: g.a, player2Points: g.b })),
    player1CurrentPoints: m.points_a,
    player2CurrentPoints: m.points_b,
    setIndex: m.current_set - 1,
    pointHistory: history.pointHistory,
    setPointHistory: history.setPointHistory,
  };
  return { m, before, tableId: m.table_id };
}
