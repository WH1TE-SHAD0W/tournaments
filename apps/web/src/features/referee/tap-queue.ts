import { isSetFinished } from '@tournaments/rules';

/**
 * The tap queue of the scoring screen (SCO-005 AC1, LIV-003). Pure: no I/O, no clock, no React. The hook in
 * `use-scoring.ts` feeds it the list, the taps of the referee and the answers of the server, and sends the head.
 *
 * The rules this module keeps:
 * - Each tap gets the next sequence number (`lastTapSeq + 1`, then one more per queued tap) and its own request id.
 *   Taps are sent one at a time, in order, so a fast burst counts every tap (LIV-003 AC2).
 * - A pending tap is never part of the confirmed score. The screen shows it as pending until the server answers.
 * - The server's answer is the truth. A lost answer keeps the head in the queue: it is sent again with the SAME request
 *   id and the same seq, so the server answers with the result it already has (LIV-003 AC3) or applies it once.
 * - A refusal ends the queue: the taps that were still waiting are not counted, and the notice says how many. The
 *   confirmed state becomes the server's state from the refusal (or from the list).
 */

export type Side = 'A' | 'B';

/** Why no tap can be made on this screen at all. The refusal notices are separate (`Notice`). */
export type Stop =
  | 'not-started' // called or queued: the match has not started (SCO-003)
  | 'other-holder' // another phone holds a live lock (SCO-004)
  | 'expired-holder' // a lock held by another phone ran out; taking it over is not on this screen yet
  | 'not-held' // in play, nobody holds it
  | 'locked' // a tap was refused with MATCH_LOCKED: another phone took the match over
  | 'session' // 401: the referee session ended, back to the PIN
  | 'not-found' // not in the list (finished or unknown) or 404
  | 'invalid'; // INVALID_STATE: the match or set cannot take points now

/** What the server last confirmed. Never includes pending taps. */
export interface Confirmed {
  version: number;
  lastTapSeq: number;
  points: [number, number];
  sets: [number, number];
  currentSet: number;
  /** Only a tap reply says it (SCO-006 AC3 and the match result); a list does not, so it is false after a reload. */
  matchWon: boolean;
}

export interface PendingTap {
  requestId: string;
  seq: number;
  side: Side;
}

export type Notice =
  | { kind: 'stale'; dropped: number } // STALE_VERSION: the match changed; the screen took the server's version
  | { kind: 'conflict-counted'; dropped: number } // CONFLICT: the last tap had counted; later taps did not
  | { kind: 'conflict-lost'; dropped: number } // CONFLICT: the last tap did not count
  | { kind: 'invalid'; dropped: number } // INVALID_STATE
  | { kind: 'unknown'; dropped: number }; // any other refusal

export interface TapState {
  confirmed: Confirmed | null;
  queue: PendingTap[];
  /** The head is out with the server (or its answer has not come yet). */
  sending: boolean;
  /** Answers that did not come for the head in a row; drives the retry delay. */
  attempts: number;
  stop: Stop | null;
  notice: Notice | null;
}

export const initialTapState: TapState = { confirmed: null, queue: [], sending: false, attempts: 0, stop: null, notice: null };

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

/** The refusals the server gives a tap, by their code (the 409 body's `code`), plus the ones the transport maps. */
export type Refusal = 'MATCH_LOCKED' | 'STALE_VERSION' | 'CONFLICT' | 'INVALID_STATE' | 'SESSION' | 'NOT_FOUND' | 'OTHER';

/** What the list says about the match (only what this screen needs). */
export interface ListSeed {
  version: number;
  lastTapSeq: number;
  points: [number, number];
  sets: [number, number];
  currentSet: number;
}

export type TapAction =
  | { type: 'list'; stop: Stop | null; seed: ListSeed | null }
  | { type: 'tap'; side: Side; requestId: string }
  | { type: 'sent' }
  | { type: 'confirmed'; reply: TapReply }
  | { type: 'no-answer' }
  | { type: 'refused'; code: Refusal; server: Confirmed | null }
  | { type: 'dismiss' };

/** The retry delay for the head after `attempts` answers that did not come: 0, 0.5 s, 1 s, 2 s, 4 s, then 8 s. */
export function retryDelayMs(attempts: number): number {
  if (attempts <= 0) return 0;
  return Math.min(8000, 500 * 2 ** (attempts - 1));
}

/** The state the screen shows: the confirmed points plus the queued taps, per side (never saved until confirmed). */
export function displayed(state: TapState): { points: [number, number]; pending: [number, number]; finished: boolean; matchWon: boolean } {
  const base: [number, number] = state.confirmed ? [state.confirmed.points[0], state.confirmed.points[1]] : [0, 0];
  const pending: [number, number] = [0, 0];
  for (const tap of state.queue) pending[tap.side === 'A' ? 0 : 1] += 1;
  const points: [number, number] = [base[0] + pending[0], base[1] + pending[1]];
  const finished = state.confirmed !== null && isSetFinished(points[0], points[1]);
  return { points, pending, finished, matchWon: state.confirmed?.matchWon === true };
}

/** A tap is accepted only with a confirmed state, no stop, and no finished set or match in the shown score. */
export function canTap(state: TapState): boolean {
  if (state.confirmed === null || state.stop !== null) return false;
  const shown = displayed(state);
  return !shown.finished && !shown.matchWon;
}

/** The sequence number the next tap gets. */
export function nextSeq(state: TapState): number {
  const last = state.queue.length > 0 ? state.queue[state.queue.length - 1].seq : (state.confirmed?.lastTapSeq ?? 0);
  return last + 1;
}

/** Confirmed state from a 409 body's match (`RefereeMatchState`): null when the match has no live row (not started). */
export function confirmedFromMatch(match: {
  version: number;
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
    matchWon: false,
  };
}

/** Taps still waiting after a server state: those with a seq above what the server has applied. */
function unappliedAfter(queue: PendingTap[], serverSeq: number): number {
  return queue.filter((tap) => tap.seq > serverSeq).length;
}

export function reduceTap(state: TapState, action: TapAction): TapState {
  switch (action.type) {
    case 'list': {
      // The list is the read side: it sets the stop and, when nothing is pending, the confirmed state. Never backwards.
      if (action.stop !== null && state.queue.length > 0) {
        return { ...state, stop: action.stop, queue: [], sending: false, attempts: 0, notice: { kind: 'unknown', dropped: state.queue.length } };
      }
      let confirmed = state.confirmed;
      if (action.seed && state.queue.length === 0 && !state.sending) {
        const s = action.seed;
        if (confirmed === null || s.lastTapSeq >= confirmed.lastTapSeq) {
          confirmed = { version: s.version, lastTapSeq: s.lastTapSeq, points: s.points, sets: s.sets, currentSet: s.currentSet, matchWon: false };
        }
      }
      return { ...state, confirmed, stop: action.stop };
    }

    case 'tap': {
      if (!canTap(state)) return state;
      return { ...state, queue: [...state.queue, { requestId: action.requestId, seq: nextSeq(state), side: action.side }] };
    }

    case 'sent':
      return state.queue.length > 0 ? { ...state, sending: true } : state;

    case 'confirmed': {
      const { reply } = action;
      // A reply for a tap that was already dropped still tells the truth: it moves the confirmed state forward only.
      const newer = state.confirmed === null || reply.seq > state.confirmed.lastTapSeq;
      const confirmed = newer
        ? {
            version: reply.version,
            lastTapSeq: reply.seq,
            points: reply.points,
            sets: reply.sets,
            currentSet: reply.currentSet,
            matchWon: reply.matchWon,
          }
        : state.confirmed;
      return {
        ...state,
        confirmed,
        queue: state.queue.filter((tap) => tap.seq > reply.seq),
        sending: false,
        attempts: 0,
        notice: state.notice,
      };
    }

    case 'no-answer':
      return { ...state, sending: false, attempts: state.attempts + 1 };

    case 'refused': {
      const serverSeq = action.server?.lastTapSeq ?? state.confirmed?.lastTapSeq ?? 0;
      const base = { ...state, sending: false, attempts: 0 };
      switch (action.code) {
        case 'MATCH_LOCKED':
          return { ...base, queue: [], stop: 'locked', notice: null };
        case 'SESSION':
          return { ...base, queue: [], stop: 'session', notice: null };
        case 'NOT_FOUND':
          return { ...base, queue: [], stop: 'not-found', notice: null };
        case 'STALE_VERSION': {
          const dropped = unappliedAfter(state.queue, serverSeq);
          return { ...base, confirmed: action.server ?? state.confirmed, queue: [], notice: { kind: 'stale', dropped } };
        }
        case 'CONFLICT': {
          const head = state.queue[0];
          const counted = head !== undefined && head.seq <= serverSeq;
          const dropped = unappliedAfter(state.queue, serverSeq);
          return {
            ...base,
            confirmed: action.server ?? state.confirmed,
            queue: [],
            notice: counted ? { kind: 'conflict-counted', dropped } : { kind: 'conflict-lost', dropped },
          };
        }
        case 'INVALID_STATE': {
          const dropped = unappliedAfter(state.queue, serverSeq);
          return { ...base, confirmed: action.server ?? state.confirmed, queue: [], stop: 'invalid', notice: { kind: 'invalid', dropped } };
        }
        case 'OTHER':
        default:
          return { ...base, queue: [], notice: { kind: 'unknown', dropped: state.queue.length } };
      }
    }

    case 'dismiss':
      return { ...state, notice: null };
  }
}
