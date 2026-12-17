import { isSetFinished, setsNeededToWin } from '@tournaments/rules';

/**
 * The tap queue of the scoring screen (SCO-005 AC1, LIV-003). Pure: no I/O, no React. The hook in `use-scoring.ts`
 * feeds it the list, the referee's taps and the server's answers, and sends the head of the queue.
 *
 * The rules this module keeps:
 * - Each tap gets the next sequence number and its own request id. Taps go one at a time, in order (LIV-003 AC2).
 * - A waiting tap is never part of the confirmed score: it is shown as pending until the server answers.
 * - A lost answer keeps the head: it is sent again with the SAME request id and seq (LIV-003 AC3). A head that
 *   has had a lost answer is "ambiguous": the screen cannot know whether the server applied it.
 * - A refusal ends the queue. Taps that cannot have counted are reported as dropped; the screen never says a
 *   tap was counted unless the server's answer to that tap says so.
 * - The list seeds the state only when it is not older than what the screen has: a newer version, or the same
 *   version with a seq that is not lower. A list never overwrites waiting taps.
 */

export type Side = 'A' | 'B';
export type BestOf = 3 | 5 | 7;

/** Why no tap can be made on this screen at all. */
export type Stop =
  | 'not-started' // called or queued: the match has not started (SCO-003)
  | 'other-holder' // another phone holds a live lock (SCO-004)
  | 'expired-holder' // a lock held by another phone ran out; taking it over is not on this screen yet
  | 'not-held' // in play, nobody holds it
  | 'locked' // a tap was refused with MATCH_LOCKED: another phone took the match over
  | 'session' // the referee session ended: the screen waits for its notice to be read, then the PIN
  | 'not-found' // not in the list (finished or unknown) or 404
  | 'invalid'; // INVALID_STATE: the match or set cannot take points now

/** What the server last confirmed. Never includes waiting taps. */
export interface Confirmed {
  version: number;
  lastTapSeq: number;
  points: [number, number];
  sets: [number, number];
  currentSet: number;
  bestOf: BestOf | null;
  /** True only when a tap reply said the match is won (SCO-006 AC3). Other answers derive it from the sets. */
  matchWon: boolean;
}

export interface PendingTap {
  requestId: string;
  seq: number;
  side: Side;
}

/**
 * `dropped` counts the taps that certainly did not count. `unsure` is set when one more tap was sent and its answer
 * never came: the server may have counted it, so the screen must not say that it did not.
 */
export type Notice = { unsure?: true } & (
  | { kind: 'stale'; dropped: number } // STALE_VERSION: the match changed; nothing was applied
  | { kind: 'conflict-lost'; dropped: number } // CONFLICT, no lost answer before: the waiting taps did not count
  | { kind: 'conflict-unknown'; dropped: number } // CONFLICT after a lost answer, or without the server's state
  | { kind: 'invalid'; dropped: number } // INVALID_STATE
  | { kind: 'locked'; dropped: number } // MATCH_LOCKED: another phone took the match over
  | { kind: 'session'; dropped: number } // 401: the referee session ended
  | { kind: 'not-found'; dropped: number } // 404
  | { kind: 'stopped'; dropped: number } // the list says this phone no longer holds the match
  | { kind: 'unknown'; dropped: number } // any other refusal
);

export interface TapState {
  confirmed: Confirmed | null;
  queue: PendingTap[];
  /** The head is out with the server. */
  sending: boolean;
  /** Answers that did not come for the head in a row (the head is ambiguous when above 0). */
  attempts: number;
  /** The server asked for a wait before the next attempt (Retry-After), in ms. */
  retryAfterMs: number | null;
  /** When the first answer for the head was lost, in ms since the epoch; null when it has been answered. */
  unansweredSince: number | null;
  /** After a refusal the taps wait until a list fetched after it has arrived (the refreshed score is shown first). */
  holdSince: number | null;
  stop: Stop | null;
  notice: Notice | null;
}

export const initialTapState: TapState = {
  confirmed: null,
  queue: [],
  sending: false,
  attempts: 0,
  retryAfterMs: null,
  unansweredSince: null,
  holdSince: null,
  stop: null,
  notice: null,
};

/** The server's reply to an applied tap (`TapResult` in apps/server/src/modules/scoring/tap.ts). */
export interface TapReply {
  seq: number;
  version: number;
  currentSet: number;
  points: [number, number];
  sets: [number, number];
  server: Side;
  setFinished: boolean;
  matchWon: boolean;
}

/** The refusals of a tap, by code; the transport maps 401 and 404 to SESSION and NOT_FOUND. */
export type Refusal = 'MATCH_LOCKED' | 'STALE_VERSION' | 'CONFLICT' | 'INVALID_STATE' | 'SESSION' | 'NOT_FOUND' | 'OTHER';

/** What the list says about the match (only what this screen needs). `lastTapSeq` is null unless this phone holds it. */
export interface ListSeed {
  version: number;
  lastTapSeq: number | null;
  points: [number, number];
  sets: [number, number];
  currentSet: number;
  bestOf: BestOf | null;
}

export type TapAction =
  | { type: 'list'; stop: Stop | null; seed: ListSeed | null; fetchedAt: number }
  | { type: 'tap'; side: Side; requestId: string }
  | { type: 'sent' }
  | { type: 'confirmed'; reply: TapReply }
  | { type: 'no-answer'; at: number; retryAfterMs: number | null }
  | { type: 'refused'; code: Refusal; server: Confirmed | null; at: number }
  | { type: 'dismiss' };

/** The retry delay for the head after `attempts` answers that did not come: 0, 0.5 s, 1 s, 2 s, 4 s, then 8 s. */
export function retryDelayMs(attempts: number): number {
  if (attempts <= 0) return 0;
  return Math.min(8000, 500 * 2 ** (attempts - 1));
}

/** True when the set and match counts say the match is won: the sets needed by its format. */
function reachedSets(sets: [number, number], bestOf: BestOf | null): boolean {
  if (bestOf === null) return false;
  const needed = setsNeededToWin(bestOf);
  return sets[0] >= needed || sets[1] >= needed;
}

/** The state the screen shows: the confirmed points plus the waiting taps, per side. */
export function displayed(state: TapState): {
  points: [number, number];
  pending: [number, number];
  finished: boolean;
  matchWon: boolean;
} {
  const base: [number, number] = state.confirmed ? [state.confirmed.points[0], state.confirmed.points[1]] : [0, 0];
  const pending: [number, number] = [0, 0];
  for (const tap of state.queue) pending[tap.side === 'A' ? 0 : 1] += 1;
  const points: [number, number] = [base[0] + pending[0], base[1] + pending[1]];
  const confirmed = state.confirmed;
  const finished = confirmed !== null && isSetFinished(points[0], points[1]);
  let matchWon = confirmed?.matchWon === true || (confirmed !== null && reachedSets(confirmed.sets, confirmed.bestOf));
  if (finished && confirmed && confirmed.bestOf !== null) {
    // The finished set would be confirmed by the referee; if it wins the match, the screen says so (SCO-007 AC1).
    const winner = points[0] > points[1] ? 0 : 1;
    const sets: [number, number] = [confirmed.sets[0], confirmed.sets[1]];
    sets[winner] += 1;
    matchWon = matchWon || reachedSets(sets, confirmed.bestOf);
  }
  return { points, pending, finished, matchWon };
}

/** A tap is accepted only with a confirmed state, no stop, no hold, and no finished set or match in the shown score. */
export function canTap(state: TapState): boolean {
  if (state.confirmed === null || state.stop !== null || state.holdSince !== null) return false;
  const shown = displayed(state);
  return !shown.finished && !shown.matchWon;
}

/** The sequence number the next tap gets. */
export function nextSeq(state: TapState): number {
  const last = state.queue.length > 0 ? state.queue[state.queue.length - 1].seq : (state.confirmed?.lastTapSeq ?? 0);
  return last + 1;
}

/** Confirmed state from a 409 body's match (`RefereeMatchState`): null when the match has no live row (not started). */
/** The formats the rules have: a number from the server becomes a BestOf, anything else is unknown (null). */
export function toBestOf(n: number): BestOf | null {
  return n === 3 || n === 5 || n === 7 ? n : null;
}

export function confirmedFromMatch(match: {
  version: number;
  bestOf: number;
  live: { currentSet: number; pointsA: number; pointsB: number; lastTapSeq: number } | null;
  games: { pointsA: number; pointsB: number }[];
}): Confirmed | null {
  if (!match.live) return null;
  return {
    version: match.version,
    lastTapSeq: match.live.lastTapSeq,
    points: [match.live.pointsA, match.live.pointsB],
    sets: [match.games.filter((g) => g.pointsA > g.pointsB).length, match.games.filter((g) => g.pointsB > g.pointsA).length],
    currentSet: match.live.currentSet,
    bestOf: toBestOf(match.bestOf),
    matchWon: false,
  };
}

/** Accept a list only if it is not older than the screen: a newer version, or the same version with no lower seq. */
function listIsCurrent(seed: ListSeed, confirmed: Confirmed | null): boolean {
  if (confirmed === null) return true;
  if (seed.version < confirmed.version) return false;
  if (seed.version > confirmed.version) return true;
  // Same version: only a holder's list has a seq to compare; another phone's list cannot move the seq.
  return seed.lastTapSeq === null || seed.lastTapSeq >= confirmed.lastTapSeq;
}

export function reduceTap(state: TapState, action: TapAction): TapState {
  switch (action.type) {
    case 'list': {
      // A stop from the list while taps wait: they are not sent any more, and the notice says how many did not count.
      if (action.stop !== null && state.queue.length > 0) {
        // The head is out with the server or its answer was lost: it may have counted, so it is not among the dropped.
        const unsure = state.sending || state.attempts > 0;
        return {
          ...state,
          stop: action.stop,
          queue: [],
          sending: false,
          attempts: 0,
          retryAfterMs: null,
          unansweredSince: null,
          notice: {
            kind: action.stop === 'session' ? 'session' : 'stopped',
            dropped: state.queue.length - (unsure ? 1 : 0),
            ...(unsure ? { unsure: true as const } : {}),
          },
          holdSince: clearHold(state.holdSince, action.fetchedAt),
        };
      }
      let confirmed = state.confirmed;
      const seed = action.seed;
      if (seed && state.queue.length === 0 && !state.sending && listIsCurrent(seed, state.confirmed)) {
        confirmed = {
          version: seed.version,
          lastTapSeq: seed.lastTapSeq ?? state.confirmed?.lastTapSeq ?? 0,
          points: seed.points,
          sets: seed.sets,
          currentSet: seed.currentSet,
          bestOf: seed.bestOf,
          matchWon: false,
        };
      }
      // A lock another phone took over, or a state the server calls invalid, stays stopped: a list that still
      // shows this phone as holder does not restart the panels by itself.
      const sticky = state.stop === 'locked' || state.stop === 'invalid';
      const stop = sticky && action.stop === null ? state.stop : action.stop;
      // A session that ended always has a notice: its button is the way to the PIN page.
      const notice = stop === 'session' && state.stop !== 'session' ? { kind: 'session' as const, dropped: 0 } : state.notice;
      return { ...state, confirmed, stop, notice, holdSince: clearHold(state.holdSince, action.fetchedAt) };
    }

    case 'tap': {
      if (!canTap(state)) return state;
      return { ...state, queue: [...state.queue, { requestId: action.requestId, seq: nextSeq(state), side: action.side }] };
    }

    case 'sent':
      return state.queue.length > 0 ? { ...state, sending: true } : state;

    case 'confirmed': {
      const { reply } = action;
      const newer = state.confirmed === null || reply.seq > state.confirmed.lastTapSeq;
      const confirmed = newer
        ? {
            version: reply.version,
            lastTapSeq: reply.seq,
            points: reply.points,
            sets: reply.sets,
            currentSet: reply.currentSet,
            bestOf: state.confirmed?.bestOf ?? null,
            matchWon: reply.matchWon,
          }
        : state.confirmed;
      return {
        ...state,
        confirmed,
        queue: state.queue.filter((tap) => tap.seq > reply.seq),
        sending: false,
        attempts: 0,
        retryAfterMs: null,
        unansweredSince: null,
      };
    }

    case 'no-answer':
      // The queue was ended meanwhile (the list stopped this phone): there is no tap to send again.
      if (state.queue.length === 0) return { ...state, sending: false };
      return {
        ...state,
        sending: false,
        attempts: state.attempts + 1,
        retryAfterMs: action.retryAfterMs,
        unansweredSince: state.unansweredSince ?? action.at,
      };

    case 'refused': {
      // The queue was ended meanwhile: its notice already says what happened to the taps.
      if (state.queue.length === 0) return { ...state, sending: false };
      // A head with a lost answer before may have been applied: the screen cannot then say what happened.
      const ambiguous = state.attempts > 0;
      // With an ambiguous head only the taps behind it are certain not to have counted.
      const waiting = state.queue.length - (ambiguous ? 1 : 0);
      const unsure = ambiguous ? { unsure: true as const } : {};
      const base = { ...state, sending: false, attempts: 0, retryAfterMs: null, unansweredSince: null };
      switch (action.code) {
        case 'MATCH_LOCKED':
          return { ...base, queue: [], stop: 'locked', notice: { kind: 'locked', dropped: waiting, ...unsure } };
        case 'SESSION':
          return { ...base, queue: [], stop: 'session', notice: { kind: 'session', dropped: waiting, ...unsure } };
        case 'NOT_FOUND':
          return { ...base, queue: [], stop: 'not-found', notice: { kind: 'not-found', dropped: waiting, ...unsure } };
        case 'STALE_VERSION':
          return {
            ...base,
            confirmed: action.server ?? state.confirmed,
            queue: [],
            holdSince: action.at,
            notice: { kind: 'stale', dropped: waiting, ...unsure },
          };
        case 'CONFLICT': {
          // The server's state for this seq says only that some tap took it: this request is not proof of it.
          // A head that was never sent without an answer cannot have been applied by this screen, so it is lost.
          const unknown = action.server === null || ambiguous;
          return {
            ...base,
            confirmed: action.server ?? state.confirmed,
            queue: [],
            holdSince: action.at,
            notice: { kind: unknown ? 'conflict-unknown' : 'conflict-lost', dropped: waiting },
          };
        }
        case 'INVALID_STATE':
          return { ...base, confirmed: action.server ?? state.confirmed, queue: [], stop: 'invalid', notice: { kind: 'invalid', dropped: waiting, ...unsure } };
        case 'OTHER':
        default:
          return { ...base, queue: [], holdSince: action.at, notice: { kind: ambiguous ? 'conflict-unknown' : 'unknown', dropped: waiting } };
      }
    }

    case 'dismiss':
      return { ...state, notice: null };
  }
}

/** A hold ends with a list that was fetched after the refusal that set it. */
function clearHold(holdSince: number | null, fetchedAt: number): number | null {
  return holdSince !== null && fetchedAt >= holdSince ? null : holdSince;
}
