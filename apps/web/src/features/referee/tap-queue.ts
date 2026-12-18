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
 * - Undo (SCO-008) and the confirm of a finished set (SCO-006) take the next sequence number and the same single
 *   sender: each is sent only when no tap waits, nothing else is out, and the screen is not held or stopped. While
 *   one is out no tap is accepted (canTap), and the panels and Undo are off.
 * - The question that finishes a set (SCO-006 AC1) opens by itself only for a finished CONFIRMED score that the
 *   server has not stored, with no tap waiting. A cancel keeps the set open and is remembered for that score
 *   (`promptCancelledSeq`), so the question does not pop open again by itself; the next finished score (a later
 *   tap, or an undo that finishes a set again) has another sequence number and opens it.
 * - `Confirmed.matchWon` means "the server stored a won set". A tap or an undo never stores one, so their replies
 *   never set it; a finished set that would win the match is shown by `displayed` (SCO-007 AC1), not stored.
 */

export type Side = 'A' | 'B';
export type BestOf = 3 | 5 | 7;

/** Why no tap can be made on this screen at all. */
export type Stop =
  | 'invalid-undo' // an undo answered INVALID_STATE: the match is no longer in play (SCO-008)
  | 'not-started' // called or queued: the match has not started (SCO-003)
  | 'other-holder' // another phone holds a live lock (SCO-004)
  | 'expired-holder' // a lock held by another phone ran out; taking it over is not on this screen yet
  | 'not-held' // in play, nobody holds it
  | 'locked' // a tap was refused with MATCH_LOCKED: another phone took the match over
  | 'session' // the referee session ended: the screen waits for its notice to be read, then the PIN
  | 'not-found' // not in the list (finished or unknown) or 404
  | 'invalid'; // INVALID_STATE: the match or set cannot take points now

/** One finished set of a match: its number and its points (the server's `games`, SCO-007 AC1). */
export interface FinishedSet {
  index: number;
  pointsA: number;
  pointsB: number;
}

/** The sets won by each side, counted from the finished sets when they are known; otherwise the fallback (the count the reply gave). */
export function setsOf(games: FinishedSet[] | null | undefined, fallback: [number, number]): [number, number] {
  if (games == null) return fallback;
  return [games.filter((g) => g.pointsA > g.pointsB).length, games.filter((g) => g.pointsB > g.pointsA).length];
}

/** Both lists hold the same finished sets with the same points (the stored result is the one this phone confirmed). */
export function sameSets(a: FinishedSet[] | null | undefined, b: FinishedSet[] | null | undefined): boolean {
  if (a == null || b == null || a.length !== b.length) return false;
  return a.every((g, i) => g.index === b[i].index && g.pointsA === b[i].pointsA && g.pointsB === b[i].pointsB);
}

/** The finished sets with one set stored: the same number is replaced, the list stays in set order. Null stays null. */
export function withSet(games: FinishedSet[] | null | undefined, set: FinishedSet): FinishedSet[] | null {
  if (games == null) return null;
  return [...games.filter((g) => g.index !== set.index), { index: set.index, pointsA: set.pointsA, pointsB: set.pointsB }].sort((a, b) => a.index - b.index);
}

/** The finished sets without the sets from `index` on: an undo that reopens a set takes its points back. Null stays null. */
export function withoutSetsFrom(games: FinishedSet[] | null | undefined, index: number): FinishedSet[] | null {
  return games == null ? null : games.filter((g) => g.index < index);
}

/** What the server last confirmed. Never includes waiting taps. */
export interface Confirmed {
  version: number;
  lastTapSeq: number;
  points: [number, number];
  sets: [number, number];
  currentSet: number;
  bestOf: BestOf | null;
  /**
   * The finished sets with their points, in order (SCO-007 AC1), or null when the list that gave the score did not carry
   * them (an older server). The sets count is counted from these when they are known: one source for both.
   */
  games?: FinishedSet[] | null;
  /** True only when the server stored a won set (a confirm reply that says `matchWon`, or a refusal's state). */
  matchWon: boolean;
}

export interface PendingTap {
  requestId: string;
  seq: number;
  side: Side;
}

/**
 * `dropped` counts the taps that certainly did not count. `unsure` is set when one more tap was sent and its answer
 * never came: the server may have counted it, so the screen must not say that it did not. `undo` and `confirm` say
 * which request the notice is about when it is not a tap.
 */
export type Notice = { unsure?: true; undo?: true; confirm?: true; finish?: true } & (
  | { kind: 'stale'; dropped: number } // STALE_VERSION: the match changed; nothing was applied
  | { kind: 'conflict-lost'; dropped: number } // CONFLICT, no lost answer before: the waiting taps did not count
  | { kind: 'conflict-unknown'; dropped: number } // CONFLICT after a lost answer, or without the server's state
  | { kind: 'invalid'; dropped: number } // INVALID_STATE
  | { kind: 'locked'; dropped: number } // MATCH_LOCKED: another phone took the match over
  | { kind: 'session'; dropped: number } // 401: the referee session ended
  | { kind: 'not-found'; dropped: number } // 404
  | { kind: 'stopped'; dropped: number } // the list says this phone no longer holds the match
  | { kind: 'unknown'; dropped: number } // any other refusal
  | { kind: 'undone'; dropped: 0 } // an applied undo (SCO-008): the only notice that says a step was taken back
  | { kind: 'nothing-to-undo'; dropped: 0 } // NOTHING_TO_UNDO: no point left to take back
  | { kind: 'order-unknown'; dropped: 0 } // ORDER_UNKNOWN: the order of the points is not known; the desk corrects it
  | { kind: 'undo-stale'; dropped: 0 } // STALE_VERSION on an undo: nothing applied
  | { kind: 'undo-conflict'; dropped: 0 } // CONFLICT on an undo: its sequence number was taken; nothing applied
  | { kind: 'undo-failed'; dropped: 0 } // any other refusal of an undo
  | { kind: 'undo-unknown'; dropped: 0 } // an undo whose answer was lost before: the screen cannot say what happened
  | { kind: 'undo-invalid'; dropped: 0 } // INVALID_STATE on an undo: the match is no longer in play (SCO-008)
  | { kind: 'set-confirmed'; dropped: 0 } // an applied confirm, or a refused one whose state shows the set stored (SCO-006 AC2)
  | { kind: 'confirm-stale'; dropped: 0 } // STALE_VERSION on a confirm: the set is not stored; the score is the server's
  | { kind: 'confirm-conflict'; dropped: 0 } // CONFLICT on a confirm, and the server's state shows the set not stored
  | { kind: 'confirm-invalid'; dropped: 0 } // INVALID_STATE on a confirm: the set cannot be stored now
  | { kind: 'confirm-failed'; dropped: 0 } // any other refusal of a confirm, with no lost answer before
  | { kind: 'confirm-unknown'; dropped: 0 } // a confirm whose answer was lost and the server's state did not come back
  | { kind: 'finish-stale'; dropped: 0 } // STALE_VERSION on the finish: the match is not finished; the score is the server's
  | { kind: 'finish-conflict'; dropped: 0 } // CONFLICT on the finish, and no state shows the match completed (SCO-007 AC2)
  | { kind: 'finish-invalid'; dropped: 0 } // INVALID_STATE on the finish, and the state does not show it completed
  | { kind: 'finish-failed'; dropped: 0 } // any other refusal of the finish, with no lost answer before
  | { kind: 'finish-unknown'; dropped: 0 } // a finish whose answer was lost and no state came back that shows it completed
);

/** One finish reply (`FinishMatchResult` in apps/server/src/modules/scoring/finish-match.ts; the route answers `finish`). */
export interface FinishReply {
  seq: number;
  version: number;
  status: 'completed';
  winner: Side;
  sets: [number, number];
  games: { index: number; pointsA: number; pointsB: number }[];
}

/** One request that changes the match's data and takes the next sequence number: Undo or the confirm of a set. */
export interface PendingUndo {
  requestId: string;
  seq: number;
  version: number;
  sending: boolean;
  attempts: number;
  retryAfterMs: number | null;
  unansweredSince: number | null;
}

/** The confirm-set on its way (SCO-006 AC2): the same shape and the same sender as an undo. */
export type PendingConfirm = PendingUndo;
/** The finish of the match (SCO-007 AC2): the same shape and the same sender as a confirm. */
export type PendingFinish = PendingUndo;

export interface TapState {
  confirmed: Confirmed | null;
  queue: PendingTap[];
  /** The undo that is out or waiting for its answer; no tap is accepted while it is set. */
  undo: PendingUndo | null;
  /** The confirm of a finished set that is out or waiting for its answer; no tap is accepted while it is set. */
  confirm: PendingConfirm | null;
  /** The finish of the match that is out or waiting for its answer (SCO-007 AC2); no tap or undo while it is set. */
  finish: PendingFinish | null;
  /** The sequence number of the finished score the referee cancelled; the question does not reopen for it by itself. */
  promptCancelledSeq: number | null;
  /** The sequence number of the won score whose finish question the referee cancelled (SCO-007 AC3). */
  finishCancelledSeq: number | null;
  /** The server stored the match as completed: the screen goes back to the match list (SCO-007 AC3). */
  stored: boolean;
  /** The head is out with the server. */
  sending: boolean;
  /** Answers that did not come for the head in a row (the head is ambiguous when above 0). */
  attempts: number;
  /** The server asked for a wait before the next attempt (Retry-After), in ms. */
  retryAfterMs: number | null;
  /**
   * The waiting taps are not known to be synced (SCO-013 AC1): a send's answer was lost, or taps were kept over a reload.
   * Set by such a send or a restore; cleared when nothing waits, so the badge stays until every tap is applied.
   */
  unsynced: boolean;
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
  undo: null,
  confirm: null,
  finish: null,
  promptCancelledSeq: null,
  finishCancelledSeq: null,
  stored: false,
  sending: false,
  attempts: 0,
  retryAfterMs: null,
  unansweredSince: null,
  holdSince: null,
  stop: null,
  notice: null,
  unsynced: false,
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
export type Refusal =
  | 'MATCH_LOCKED'
  | 'STALE_VERSION'
  | 'CONFLICT'
  | 'INVALID_STATE'
  | 'NOTHING_TO_UNDO' // undo only: no point or set to take back (SCO-008)
  | 'ORDER_UNKNOWN' // undo only: the order of the points is not known; undo never guesses
  | 'SESSION'
  | 'NOT_FOUND'
  | 'OTHER';

/** The server's reply to an applied undo (`UndoReply` in apps/server/src/modules/scoring/undo.ts). */
export interface UndoReply extends TapReply {
  /** True when the undo opened a confirmed set again (SCO-008 item 1). */
  reopened: boolean;
}

/** The server's reply to an applied confirm (`ConfirmSetResult` in apps/server/src/modules/scoring/confirm-set.ts). */
export interface ConfirmReply {
  seq: number;
  /** The raised version: the next live action carries it. */
  version: number;
  set: { index: number; pointsA: number; pointsB: number; startedAt: string | null; endedAt: string };
  /** Sets won so far, the confirmed one included. */
  sets: [number, number];
  /** True when the confirmed set won the match; the live row then keeps the final points and no set opens. */
  matchWon: boolean;
  /** The set that was opened, or null when the match is won. */
  next: { currentSet: number; points: [number, number]; server: Side } | null;
}

/** What the list says about the match (only what this screen needs). `lastTapSeq` is null unless this phone holds it. */
export interface ListSeed {
  /** The finished sets with their points, or null when the list did not carry them. */
  games?: FinishedSet[] | null;
  version: number;
  lastTapSeq: number | null;
  points: [number, number];
  sets: [number, number];
  currentSet: number;
  bestOf: BestOf | null;
}

export type TapAction =
  | { type: 'list'; stop: Stop | null; seed: ListSeed | null; fetchedAt: number }
  /** The taps stored before a reload (SCO-013 AC1), read with the first list (`seed`, null when no list shows the match). */
  | { type: 'restore'; taps: PendingTap[]; version: number; seed: ListSeed | null }
  | { type: 'tap'; side: Side; requestId: string }
  | { type: 'sent' }
  | { type: 'confirmed'; reply: TapReply }
  | { type: 'no-answer'; at: number; retryAfterMs: number | null }
  | { type: 'refused'; code: Refusal; server: Confirmed | null; at: number }
  | { type: 'dismiss' }
  /** A live action that is not a tap (the timeout, SCO-009) took sequence number `seq` on the server: the next tap is after it. */
  | { type: 'seq-used'; seq: number }
  | { type: 'undo-start'; requestId: string }
  | { type: 'undo-sent' }
  | { type: 'undone'; requestId: string; reply: UndoReply }
  | { type: 'undo-no-answer'; requestId: string; at: number; retryAfterMs: number | null }
  | { type: 'undo-refused'; requestId: string; code: Refusal; server: Confirmed | null; at: number }
  | { type: 'confirm-start'; requestId: string }
  | { type: 'confirm-sent' }
  | { type: 'set-confirmed'; requestId: string; reply: ConfirmReply }
  | { type: 'confirm-no-answer'; requestId: string; at: number; retryAfterMs: number | null }
  | { type: 'confirm-refused'; requestId: string; code: Refusal; server: Confirmed | null; at: number }
  | { type: 'finish-start'; requestId: string }
  | { type: 'finish-sent' }
  | { type: 'finished'; requestId: string; reply: FinishReply }
  | { type: 'finish-no-answer'; requestId: string; at: number; retryAfterMs: number | null }
  /** `status` is the match's status in the refusal's state: `completed` proves a lost answer worked (SCO-007 AC3). */
  | { type: 'finish-refused'; requestId: string; code: Refusal; server: Confirmed | null; status: string | null; games?: FinishedSet[] | null; at: number }
  | { type: 'finish-cancel' }
  | { type: 'finish-reopen' }
  | { type: 'prompt-cancel' }
  | { type: 'prompt-open' };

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

/** True when the server has stored the match as won: a stored won set, or the stored sets reach the format's count. */
export function isStoredWon(confirmed: Confirmed): boolean {
  return confirmed.matchWon || reachedSets(confirmed.sets, confirmed.bestOf);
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
  let matchWon = confirmed !== null && isStoredWon(confirmed);
  if (finished && confirmed && confirmed.bestOf !== null) {
    // The finished set would be confirmed by the referee; if it wins the match, the screen says so (SCO-007 AC1).
    const winner = points[0] > points[1] ? 0 : 1;
    const sets: [number, number] = [confirmed.sets[0], confirmed.sets[1]];
    sets[winner] += 1;
    matchWon = matchWon || reachedSets(sets, confirmed.bestOf);
  }
  return { points, pending, finished, matchWon };
}

/**
 * The confirmed score is a finished set that the server has not stored (SCO-006 AC1). Waiting taps are not counted:
 * a finished score that is only pending is not a finished set yet.
 */
export function isSetToConfirm(state: TapState): boolean {
  const c = state.confirmed;
  return c !== null && isSetFinished(c.points[0], c.points[1]) && !isStoredWon(c);
}

/** A tap is accepted only with a confirmed state, no stop, no hold, nothing out, and no finished set or match in the shown score. */
export function canTap(state: TapState): boolean {
  if (state.confirmed === null || state.stop !== null || state.holdSince !== null || state.undo !== null || state.confirm !== null || state.finish !== null || state.stored) return false;
  const shown = displayed(state);
  return !shown.finished && !shown.matchWon;
}

/** The server has stored a won set: the match can be finished, once the referee confirms the result (SCO-007 AC1). */
export function isFinishable(state: TapState): boolean {
  return state.confirmed !== null && isStoredWon(state.confirmed) && !state.stored;
}

/** The finish is sent only with nothing else out, no tap waiting, not stopped and not held (the same rule as a confirm). */
export function canFinish(state: TapState): boolean {
  return (
    isFinishable(state) &&
    state.queue.length === 0 &&
    !state.sending &&
    state.undo === null &&
    state.confirm === null &&
    state.finish === null &&
    state.stop === null &&
    state.holdSince === null
  );
}

/**
 * The finish question is shown for a stored won match (SCO-007 AC1), with nothing else out and not stopped. It opens by
 * itself only for a score the referee has not cancelled (`finishCancelledSeq`): a cancel, a refetch or a refused answer
 * does not reopen it; the visible button does, and so does a new winning set (a new sequence number). Once waiting it stays open.
 */
export function finishMatchOpen(state: TapState): boolean {
  if (!isFinishable(state) || state.stop !== null || state.undo !== null || state.confirm !== null || state.holdSince !== null) return false;
  if (state.finish !== null) return true;
  return state.queue.length === 0 && state.finishCancelledSeq !== state.confirmed?.lastTapSeq;
}

/**
 * Undo is offered only when the score is confirmed, no tap waits or is out, nothing is held and the screen is not
 * stopped (the coordinator's rule). A finished set or a won match does not block it: the referee takes back a wrong
 * last point, before or after the set was confirmed.
 */
export function canUndo(state: TapState): boolean {
  return (
    state.confirmed !== null &&
    state.queue.length === 0 &&
    !state.sending &&
    state.undo === null &&
    state.confirm === null &&
    state.finish === null &&
    !state.stored &&
    state.stop === null &&
    state.holdSince === null
  );
}

/** The confirm of a finished set is sent only under the same conditions as an undo, and only for a set not yet stored. */
export function canConfirm(state: TapState): boolean {
  return (
    isSetToConfirm(state) &&
    state.queue.length === 0 &&
    !state.sending &&
    state.undo === null &&
    state.confirm === null &&
    state.finish === null &&
    state.stop === null &&
    state.holdSince === null
  );
}

/**
 * The question that finishes the set is shown: a finished set that is not stored, with nothing else out, not stopped,
 * and (unless it is already waiting for its answer) not cancelled for this score. A waiting tap never opens it.
 */
export function finishPromptOpen(state: TapState): boolean {
  const c = state.confirmed;
  if (c === null || !isSetToConfirm(state) || state.stop !== null || state.undo !== null || state.holdSince !== null) return false;
  if (state.confirm !== null) return true;
  return state.queue.length === 0 && state.promptCancelledSeq !== c.lastTapSeq;
}

/** The sequence number the next tap gets. */
export function nextSeq(state: TapState): number {
  const last = state.queue.length > 0 ? state.queue[state.queue.length - 1].seq : (state.confirmed?.lastTapSeq ?? 0);
  return last + 1;
}

/** The formats the rules have: a number from the server becomes a BestOf, anything else is unknown (null). */
export function toBestOf(n: number): BestOf | null {
  return n === 3 || n === 5 || n === 7 ? n : null;
}

/** Confirmed state from a refusal's match (`RefereeMatchState`): null when the match has no live row (not started). */
export function confirmedFromMatch(match: {
  version: number;
  bestOf: number;
  live: { currentSet: number; pointsA: number; pointsB: number; lastTapSeq: number } | null;
  games: { index: number; pointsA: number; pointsB: number }[];
}): Confirmed | null {
  if (!match.live) return null;
  return {
    version: match.version,
    lastTapSeq: match.live.lastTapSeq,
    points: [match.live.pointsA, match.live.pointsB],
    sets: setsOf(match.games, [0, 0]),
    games: match.games.map((g) => ({ index: g.index, pointsA: g.pointsA, pointsB: g.pointsB })),
    currentSet: match.live.currentSet,
    bestOf: toBestOf(match.bestOf),
    matchWon: false,
  };
}

/** The confirmed state a list gives (its seq is kept when the list carries none: another phone's list). */
export function confirmedFromSeed(seed: ListSeed, previous: Confirmed | null): Confirmed {
  return {
    version: seed.version,
    lastTapSeq: seed.lastTapSeq ?? previous?.lastTapSeq ?? 0,
    points: seed.points,
    sets: setsOf(seed.games, seed.sets),
    games: seed.games,
    currentSet: seed.currentSet,
    bestOf: seed.bestOf,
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

/** The server's state shows a set stored since `before`: its sets went up, or the live set moved on (a confirm applied). */
function setStoredSince(server: Confirmed, before: Confirmed): boolean {
  return server.sets[0] + server.sets[1] > before.sets[0] + before.sets[1] || server.currentSet > before.currentSet;
}

/** One action on the queue (SCO-005, SCO-006, SCO-007, SCO-008, LIV-003, SCO-013). `reduceTap` keeps the `unsynced` flag. */
function reduceAction(state: TapState, action: TapAction): TapState {
  switch (action.type) {
    case 'list': {
      // A stored finish is final: the list that follows it does not stop the screen (the screen is leaving for the list).
      if (state.stored) return state;
      // Absence from the list is not proof that the finish did not count (a walkover may have ended the match, or the
      // list may be the one that came first). While the finish is out or waiting, the list does not stop the screen: the
      // same request id gets its answer, or a refusal that says what the server's state shows (SCO-007 AC3).
      if (action.stop === 'not-found' && state.finish !== null) return { ...state, holdSince: clearHold(state.holdSince, action.fetchedAt) };
      // A stop from the list while taps wait: they are not sent any more, and the notice says how many did not count.
      if (action.stop !== null && (state.queue.length > 0 || state.undo !== null || state.confirm !== null || state.finish !== null)) {
        // The head is out with the server or its answer was lost: it may have counted, so it is not among the dropped.
        const headUnsure = state.queue.length > 0 && (state.sending || state.attempts > 0);
        // An undo, a confirm or a finish out or waiting for its answer: the same care; none of them drops a tap.
        const undoUnsure = state.undo !== null && (state.undo.sending || state.undo.attempts > 0);
        const confirmUnsure = state.confirm !== null && (state.confirm.sending || state.confirm.attempts > 0);
        const finishUnsure = state.finish !== null && (state.finish.sending || state.finish.attempts > 0);
        const unsure = headUnsure || undoUnsure || confirmUnsure || finishUnsure;
        return {
          ...state,
          stop: action.stop,
          queue: [],
          undo: null,
          confirm: null,
          finish: null,
          sending: false,
          attempts: 0,
          retryAfterMs: null,
          unansweredSince: null,
          notice: {
            kind: action.stop === 'session' ? 'session' : 'stopped',
            dropped: state.queue.length - (headUnsure ? 1 : 0),
            ...(unsure ? { unsure: true as const } : {}),
            ...(state.undo !== null ? { undo: true as const } : {}),
            ...(state.confirm !== null ? { confirm: true as const } : {}),
            ...(state.finish !== null ? { finish: true as const } : {}),
          },
          holdSince: clearHold(state.holdSince, action.fetchedAt),
        };
      }
      const seed = action.seed;
      // An admin edit while taps wait (SCO-013 AC3): a tap never raises the version, so a newer version is another writer's.
      // The server's state wins and the waiting taps are dropped; the ones the list counts (seq at or below its last) stay in it.
      // A tap that is in flight is left to its answer: the server refuses it as STALE_VERSION and the refusal says so.
      if (seed && state.confirmed !== null && state.queue.length > 0 && !state.sending && seed.version > state.confirmed.version) {
        const waiting = seed.lastTapSeq === null ? state.queue : state.queue.filter((tap) => tap.seq > (seed.lastTapSeq ?? 0));
        return {
          ...state,
          confirmed: confirmedFromSeed(seed, state.confirmed),
          queue: [],
          attempts: 0,
          retryAfterMs: null,
          unansweredSince: null,
          holdSince: clearHold(state.holdSince, action.fetchedAt),
          notice: { kind: 'stale', dropped: waiting.length },
        };
      }
      let confirmed = state.confirmed;
      if (seed && state.queue.length === 0 && !state.sending && state.undo === null && state.confirm === null && state.finish === null && listIsCurrent(seed, state.confirmed)) {
        confirmed = confirmedFromSeed(seed, state.confirmed);
      }
      // A lock another phone took over, or a state the server calls invalid, stays stopped: a list that still
      // shows this phone as holder does not restart the panels by itself.
      const sticky = state.stop === 'locked' || state.stop === 'invalid' || state.stop === 'invalid-undo';
      const stop = sticky && action.stop === null ? state.stop : action.stop;
      // A session that ended always has a notice: its button is the way to the PIN page.
      const notice = stop === 'session' && state.stop !== 'session' ? { kind: 'session' as const, dropped: 0 } : state.notice;
      return { ...state, confirmed, stop, notice, holdSince: clearHold(state.holdSince, action.fetchedAt) };
    }

    case 'tap': {
      if (!canTap(state)) return state;
      // A tap is a new point: the notice of an undo (what was taken back, or that nothing was) no longer describes the score.
      const undoNotice = state.notice?.kind === 'undone' || state.notice?.kind === 'nothing-to-undo' || state.notice?.kind === 'set-confirmed';
      return {
        ...state,
        notice: undoNotice ? null : state.notice,
        queue: [...state.queue, { requestId: action.requestId, seq: nextSeq(state), side: action.side }],
      };
    }

    case 'sent':
      return state.queue.length > 0 ? { ...state, sending: true } : state;

    case 'confirmed': {
      const { reply } = action;
      const newer = state.confirmed === null || reply.seq > state.confirmed.lastTapSeq;
      // A tap stores nothing: its matchWon is the projection of a finished set, shown by `displayed`, not stored.
      const confirmed = newer
        ? {
            version: reply.version,
            lastTapSeq: reply.seq,
            points: reply.points,
            sets: setsOf(state.confirmed?.games ?? null, reply.sets),
            games: state.confirmed?.games ?? null,
            currentSet: reply.currentSet,
            bestOf: state.confirmed?.bestOf ?? null,
            matchWon: false,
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

    case 'restore': {
      // The stored taps are put back once, before any tap or list has been applied on this screen (SCO-013 AC1).
      if (state.confirmed !== null || state.queue.length > 0 || action.taps.length === 0) return state;
      if (action.seed === null) return { ...state, queue: action.taps };
      const { seed } = action;
      // A tap whose seq the list counts was applied before the reload: only the rest still wait (LIV-003 AC3).
      const waiting = seed.lastTapSeq === null ? action.taps : action.taps.filter((tap) => tap.seq > (seed.lastTapSeq ?? 0));
      const confirmed = confirmedFromSeed(seed, null);
      // A tap never raises the version, so a version other than the stored one is an admin edit: the server's state wins.
      if (seed.version !== action.version) return { ...state, confirmed, queue: [], notice: { kind: 'stale', dropped: waiting.length } };
      return { ...state, confirmed, queue: waiting };
    }

    case 'dismiss':
      return { ...state, notice: null };

    case 'seq-used': {
      // Only a number the server confirmed moves the sequence on; a waiting tap keeps its own number (nextSeq reads the queue first).
      if (state.confirmed === null || action.seq <= state.confirmed.lastTapSeq) return state;
      return { ...state, confirmed: { ...state.confirmed, lastTapSeq: action.seq } };
    }

    case 'undo-start': {
      // A new undo takes the next sequence number, and the version the screen is showing (never a newer one).
      if (!canUndo(state) || state.confirmed === null) return state;
      return {
        ...state,
        notice: null,
        undo: {
          requestId: action.requestId,
          seq: nextSeq(state),
          version: state.confirmed.version,
          sending: false,
          attempts: 0,
          retryAfterMs: null,
          unansweredSince: null,
        },
      };
    }

    case 'undo-sent':
      return state.undo ? { ...state, undo: { ...state.undo, sending: true } } : state;

    case 'undone': {
      // An answer that comes after the undo was dropped (the list ended the screen) is not shown: the notice of that
      // stop already says what happened, and the list is the place for the server's state.
      if (state.undo === null || state.undo.requestId !== action.requestId) return state;
      const { reply } = action;
      // An undo stores no won set: `matchWon` of the reply is the projection of the restored score, not stored data.
      // A reopened set is finished again and is asked again (SCO-006), with `setFinished` in the reply.
      return {
        ...state,
        confirmed: {
          version: reply.version,
          lastTapSeq: reply.seq,
          points: reply.points,
          sets: setsOf(withoutSetsFrom(state.confirmed?.games ?? null, reply.currentSet), reply.sets),
          games: withoutSetsFrom(state.confirmed?.games ?? null, reply.currentSet),
          currentSet: reply.currentSet,
          bestOf: state.confirmed?.bestOf ?? null,
          matchWon: false,
        },
        undo: null,
        notice: { kind: 'undone', dropped: 0 },
      };
    }

    case 'undo-no-answer': {
      if (state.undo === null || state.undo.requestId !== action.requestId) return state;
      const undo = state.undo;
      return {
        ...state,
        undo: {
          ...undo,
          sending: false,
          attempts: undo.attempts + 1,
          retryAfterMs: action.retryAfterMs,
          unansweredSince: undo.unansweredSince ?? action.at,
        },
      };
    }

    case 'undo-refused': {
      if (state.undo === null || state.undo.requestId !== action.requestId) return state;
      const ambiguous = state.undo.attempts > 0;
      // The same care as a tap: an answer lost before may have applied the undo, so the screen cannot say what happened.
      const unsureUndo = ambiguous ? { unsure: true as const, undo: true as const } : { undo: true as const };
      const base = { ...state, undo: null };
      switch (action.code) {
        case 'MATCH_LOCKED':
          return { ...base, queue: [], stop: 'locked', notice: { kind: 'locked', dropped: 0, ...unsureUndo } };
        case 'SESSION':
          return { ...base, queue: [], stop: 'session', notice: { kind: 'session', dropped: 0, ...unsureUndo } };
        case 'NOT_FOUND':
          return { ...base, queue: [], stop: 'not-found', notice: { kind: 'not-found', dropped: 0, ...unsureUndo } };
        case 'INVALID_STATE':
          return {
            ...base,
            confirmed: action.server ?? state.confirmed,
            queue: [],
            stop: 'invalid-undo',
            notice: { kind: 'undo-invalid', dropped: 0, ...unsureUndo },
          };
        default:
          break;
      }
      // Every other refusal: the server's state is shown and the screen holds the undo until a fresh list has arrived.
      const kind = ambiguous ? 'undo-unknown' : undoRefusalKind(action.code);
      return { ...base, confirmed: action.server ?? state.confirmed, holdSince: action.at, notice: { kind, dropped: 0, undo: true } };
    }

    case 'confirm-start': {
      // A confirm takes the next sequence number and the version the screen is showing, like an undo.
      if (!canConfirm(state) || state.confirmed === null) return state;
      return {
        ...state,
        notice: null,
        confirm: {
          requestId: action.requestId,
          seq: nextSeq(state),
          version: state.confirmed.version,
          sending: false,
          attempts: 0,
          retryAfterMs: null,
          unansweredSince: null,
        },
      };
    }

    case 'confirm-sent':
      return state.confirm ? { ...state, confirm: { ...state.confirm, sending: true } } : state;

    case 'set-confirmed': {
      // An answer after the confirm was dropped (the list ended the screen) is not shown; the stop's notice says what happened.
      if (state.confirm === null || state.confirm.requestId !== action.requestId) return state;
      const { reply } = action;
      const before = state.confirmed;
      const newer = before === null || reply.seq > before.lastTapSeq;
      // The stored set: a won match keeps its final points on the live row (no set opens, a tap is refused); otherwise
      // the next set opens at 0:0 (SCO-006 AC2). The set number is the one that was stored, or the next one.
      const confirmed: Confirmed | null = newer
        ? {
            version: reply.version,
            lastTapSeq: reply.seq,
            points: reply.matchWon ? [reply.set.pointsA, reply.set.pointsB] : [0, 0],
            sets: setsOf(withSet(before?.games ?? null, reply.set), reply.sets),
            games: withSet(before?.games ?? null, reply.set),
            currentSet: reply.next ? reply.next.currentSet : reply.set.index,
            bestOf: before?.bestOf ?? null,
            matchWon: reply.matchWon,
          }
        : before;
      return { ...state, confirmed, confirm: null, notice: { kind: 'set-confirmed', dropped: 0, confirm: true } };
    }

    case 'confirm-no-answer': {
      if (state.confirm === null || state.confirm.requestId !== action.requestId) return state;
      const confirm = state.confirm;
      return {
        ...state,
        confirm: {
          ...confirm,
          sending: false,
          attempts: confirm.attempts + 1,
          retryAfterMs: action.retryAfterMs,
          unansweredSince: confirm.unansweredSince ?? action.at,
        },
      };
    }

    case 'confirm-refused': {
      if (state.confirm === null || state.confirm.requestId !== action.requestId) return state;
      const ambiguous = state.confirm.attempts > 0;
      const unsure = ambiguous ? { unsure: true as const } : {};
      const before = state.confirmed;
      const base = { ...state, confirm: null };
      // Only a stale version or a conflict can be a set that the server already stored (its seq was taken by it): then
      // the server's state is the proof. Any other refusal says what it says, whatever the state shows.
      const provesStored = action.code === 'CONFLICT' || action.code === 'STALE_VERSION';
      if (provesStored && action.server !== null && before !== null && setStoredSince(action.server, before)) {
        return { ...base, confirmed: action.server, notice: { kind: 'set-confirmed', dropped: 0, confirm: true } };
      }
      switch (action.code) {
        case 'MATCH_LOCKED':
          // The other phone took the match over: the server's state is shown, and the panels stop.
          return { ...base, confirmed: action.server ?? before, queue: [], stop: 'locked', notice: { kind: 'locked', dropped: 0, confirm: true, ...unsure } };
        case 'SESSION':
          return { ...base, queue: [], stop: 'session', notice: { kind: 'session', dropped: 0, confirm: true, ...unsure } };
        case 'NOT_FOUND':
          return { ...base, queue: [], stop: 'not-found', notice: { kind: 'not-found', dropped: 0, confirm: true, ...unsure } };
        default:
          break;
      }
      // Every other refusal: the server's state is shown, the set stays open, and the question does not reopen by itself
      // for this score (the referee asks again with the visible button). The taps wait until a fresh list has arrived.
      const confirmed = action.server ?? before;
      const kind = ambiguous && action.server === null ? 'confirm-unknown' : confirmRefusalKind(action.code);
      return {
        ...base,
        confirmed,
        holdSince: action.at,
        promptCancelledSeq: confirmed?.lastTapSeq ?? null,
        notice: { kind, dropped: 0, confirm: true },
      };
    }

    case 'finish-start': {
      // The finish takes the next sequence number (the server's seq rule) and the version the screen is showing.
      if (!canFinish(state) || state.confirmed === null) return state;
      return {
        ...state,
        notice: null,
        finish: {
          requestId: action.requestId,
          seq: nextSeq(state),
          version: state.confirmed.version,
          sending: false,
          attempts: 0,
          retryAfterMs: null,
          unansweredSince: null,
        },
      };
    }

    case 'finish-sent':
      return state.finish ? { ...state, finish: { ...state.finish, sending: true } } : state;

    case 'finished': {
      // An answer after the finish was dropped (the list ended the screen) is not shown; that stop's notice says what happened.
      if (state.finish === null || state.finish.requestId !== action.requestId) return state;
      const { reply } = action;
      // The match is completed: the score is the finished match's, and the screen leaves for the list (SCO-007 AC3).
      return {
        ...state,
        confirmed: state.confirmed && { ...state.confirmed, version: reply.version, lastTapSeq: reply.seq, sets: reply.sets, matchWon: true },
        finish: null,
        stored: true,
        notice: null,
      };
    }

    case 'finish-no-answer': {
      if (state.finish === null || state.finish.requestId !== action.requestId) return state;
      const finish = state.finish;
      return {
        ...state,
        finish: {
          ...finish,
          sending: false,
          attempts: finish.attempts + 1,
          retryAfterMs: action.retryAfterMs,
          unansweredSince: finish.unansweredSince ?? action.at,
        },
      };
    }

    case 'finish-refused': {
      if (state.finish === null || state.finish.requestId !== action.requestId) return state;
      const ambiguous = state.finish.attempts > 0;
      const unsure = ambiguous ? { unsure: true as const } : {};
      const before = state.confirmed;
      const base = { ...state, finish: null };
      // Only a completed state with the sets this phone confirmed proves that the finish is stored (SCO-007 AC3); a walkover is not that.
      // A completed state proves the result is stored only when it holds the same finished sets this phone confirmed: a
      // walkover that completed the match has other sets, and is not shown as stored.
      if (action.status === 'completed' && sameSets(action.games, state.confirmed?.games)) {
        return { ...base, confirmed: action.server ?? before, queue: [], stored: true, notice: null };
      }
      switch (action.code) {
        case 'MATCH_LOCKED':
          return { ...base, queue: [], stop: 'locked', notice: { kind: 'locked', dropped: 0, finish: true, ...unsure } };
        case 'SESSION':
          return { ...base, queue: [], stop: 'session', notice: { kind: 'session', dropped: 0, finish: true, ...unsure } };
        case 'NOT_FOUND':
          return { ...base, queue: [], stop: 'not-found', notice: { kind: 'not-found', dropped: 0, finish: true, ...unsure } };
        case 'INVALID_STATE':
          // Not completed and not in a state to finish (a walkover, not won): the match is stopped, the score is the server's.
          return { ...base, confirmed: action.server ?? before, queue: [], stop: 'invalid', notice: { kind: 'finish-invalid', dropped: 0, finish: true, ...unsure } };
        default:
          break;
      }
      // STALE_VERSION, CONFLICT and every other refusal: nothing is stored as far as the answer shows. The question closes,
      // the taps wait for a fresh list, and the question does not reopen by itself (the visible button asks again).
      const kind = ambiguous
        ? 'finish-unknown'
        : action.code === 'STALE_VERSION'
          ? 'finish-stale'
          : action.code === 'CONFLICT'
            ? 'finish-conflict'
            : 'finish-failed';
      const confirmed = action.server ?? before;
      return {
        ...base,
        confirmed,
        holdSince: action.at,
        finishCancelledSeq: confirmed?.lastTapSeq ?? null,
        notice: { kind, dropped: 0, finish: true, ...unsure },
      };
    }

    case 'finish-cancel':
      // Cancel keeps the match open; not possible while the finish is out (the question says it waits).
      if (state.finish !== null || state.confirmed === null) return state;
      return { ...state, finishCancelledSeq: state.confirmed.lastTapSeq };

    case 'finish-reopen':
      // The visible button asks again for this won score; the question opens only when it is due (finishMatchOpen).
      return { ...state, finishCancelledSeq: null };

    case 'prompt-cancel':
      // Cancel keeps the set open; it is not possible while the confirm is out (the question says it waits).
      if (state.confirm !== null || state.confirmed === null) return state;
      return { ...state, promptCancelledSeq: state.confirmed.lastTapSeq };

    case 'prompt-open':
      // The visible button asks again for this finished score; the question opens only when it is due (finishPromptOpen).
      return { ...state, promptCancelledSeq: null };
  }
}

/**
 * The queue after one action. The `unsynced` flag (SCO-013 AC1) is set by a lost answer of a tap and by a restore with
 * taps, and cleared once nothing waits: the badge stays on until every tap is applied, not only the one that was lost.
 */
export function reduceTap(state: TapState, action: TapAction): TapState {
  const next = reduceAction(state, action);
  if (next.queue.length === 0) return next.unsynced ? { ...next, unsynced: false } : next;
  if ((action.type === 'no-answer' || action.type === 'restore') && !next.unsynced) return { ...next, unsynced: true };
  return next;
}

/** The notice of a refusal of an undo that did not come after a lost answer (no tap is dropped by an undo). */
function undoRefusalKind(code: Refusal): 'nothing-to-undo' | 'order-unknown' | 'undo-stale' | 'undo-conflict' | 'undo-failed' {
  switch (code) {
    case 'NOTHING_TO_UNDO':
      return 'nothing-to-undo';
    case 'ORDER_UNKNOWN':
      return 'order-unknown';
    case 'STALE_VERSION':
      return 'undo-stale';
    case 'CONFLICT':
      return 'undo-conflict';
    default:
      return 'undo-failed';
  }
}

/** The notice of a refusal of a confirm that did not come after a lost answer and whose state did not prove a store. */
function confirmRefusalKind(code: Refusal): 'confirm-stale' | 'confirm-conflict' | 'confirm-invalid' | 'confirm-failed' {
  switch (code) {
    case 'STALE_VERSION':
      return 'confirm-stale';
    case 'CONFLICT':
      return 'confirm-conflict';
    case 'INVALID_STATE':
      return 'confirm-invalid';
    default:
      return 'confirm-failed';
  }
}

/** A hold ends with a list that was fetched after the refusal that set it. */
function clearHold(holdSince: number | null, fetchedAt: number): number | null {
  return holdSince !== null && fetchedAt >= holdSince ? null : holdSince;
}
