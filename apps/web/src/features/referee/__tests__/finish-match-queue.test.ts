import { describe, it, expect } from 'vitest';
import {
  canFinish,
  canTap,
  finishMatchOpen,
  initialTapState,
  isFinishable,
  reduceTap,
  type Confirmed,
  type FinishReply,
  type TapState,
} from '../tap-queue';

// SCO-007 items 1 and 3 on the pure tap queue: the question opens for a stored won match (item 1), it is sent with the
// sequence number and version the referee sees, a stored finish leaves for the list, and a refusal says only what the
// server's state shows (item 3). The screen and the real server are in finish-match-screen.test.tsx and
// finish-match-real-server.test.tsx.

/** A won match as the server stored it: the deciding set is confirmed (its points stay on the live row). */
const won = (over: Partial<Confirmed> = {}): Confirmed => ({
  version: 4,
  lastTapSeq: 22,
  points: [11, 9],
  sets: [2, 0],
  currentSet: 2,
  bestOf: 3,
  matchWon: true,
  ...over,
});

const stateOf = (confirmed: Confirmed | null, over: Partial<TapState> = {}): TapState => ({ ...initialTapState, confirmed, ...over });

const finishReply = (over: Partial<FinishReply> = {}): FinishReply => ({
  seq: 23,
  version: 5,
  status: 'completed',
  winner: 'A',
  sets: [2, 0],
  games: [
    { index: 1, pointsA: 11, pointsB: 9 },
    { index: 2, pointsA: 11, pointsB: 7 },
  ],
  ...over,
});

/** A list that shows the same match with the same score (a refetch), as the phone that holds it. */
const listSeed = (over: Partial<{ version: number; lastTapSeq: number | null; sets: [number, number]; points: [number, number]; bestOf: 3 | 5 | 7 | null; currentSet: number; games: { index: number; pointsA: number; pointsB: number }[] | null }> = {}) => ({
  version: 4,
  lastTapSeq: 22 as number | null,
  points: [11, 9] as [number, number],
  sets: [2, 0] as [number, number],
  currentSet: 2,
  bestOf: 3 as const,
  ...over,
});

/** Started from a won finish request: the question is open and the request is waiting. */
function waitingFinish(requestId = 'fin-1') {
  const opened = stateOf(won());
  const started = reduceTap(opened, { type: 'finish-start', requestId });
  return reduceTap(started, { type: 'finish-sent' });
}

/** The finished sets of the won score this phone confirmed (the same sets as the list shows). */
const WON_SETS = [
  { index: 1, pointsA: 11, pointsB: 5 },
  { index: 2, pointsA: 11, pointsB: 9 },
];

/** A finish request waiting, for a won score whose finished sets the phone knows. */
function waitingWithSets(requestId = 'fin-1') {
  const started = reduceTap(stateOf(won({ games: WON_SETS })), { type: 'finish-start', requestId });
  return reduceTap(started, { type: 'finish-sent' });
}

describe('SCO-007 AC1: the finish question for a stored won match', () => {
  it('SCO-007 AC1: a stored won match asks the result: the question is due and the finish can be sent', () => {
    const state = stateOf(won());
    expect(isFinishable(state)).toBe(true);
    expect(finishMatchOpen(state)).toBe(true);
    expect(canFinish(state)).toBe(true);
    expect(canTap(state)).toBe(false);
  });

  it('SCO-007 AC1: a finished set that is not stored yet does not ask the result (the set question comes first)', () => {
    const state = stateOf(won({ sets: [1, 0], matchWon: false, currentSet: 1, points: [11, 9] }));
    expect(isFinishable(state)).toBe(false);
    expect(finishMatchOpen(state)).toBe(false);
    expect(canFinish(state)).toBe(false);
  });

  it('SCO-007 AC1: best of 5 needs 3 sets and best of 7 needs 4, and no other count asks the result', () => {
    // The count alone decides here (no stored flag): the sets the format needs.
    const byCount = (bestOf: 5 | 7, sets: [number, number]) => stateOf(won({ bestOf, sets, matchWon: false }));
    expect(finishMatchOpen(byCount(5, [2, 2]))).toBe(false);
    expect(finishMatchOpen(byCount(5, [3, 2]))).toBe(true);
    expect(finishMatchOpen(byCount(7, [3, 3]))).toBe(false);
    expect(finishMatchOpen(byCount(7, [4, 3]))).toBe(true);
  });

  it('SCO-007 AC1: a reload with a won but unfinished match asks the result (the list seed carries the stored sets)', () => {
    const afterList = reduceTap(initialTapState, { type: 'list', stop: null, seed: listSeed(), fetchedAt: 1 });
    expect(afterList.confirmed?.sets).toEqual([2, 0]);
    expect(finishMatchOpen(afterList)).toBe(true);
  });

  it('SCO-007 AC1: Cancel keeps the match open, and a refetch of the same score does not ask again', () => {
    const cancelled = reduceTap(stateOf(won()), { type: 'finish-cancel' });
    expect(finishMatchOpen(cancelled)).toBe(false);
    expect(canTap(cancelled)).toBe(false);
    const refetched = reduceTap(cancelled, { type: 'list', stop: null, seed: listSeed(), fetchedAt: 2 });
    expect(finishMatchOpen(refetched)).toBe(false);
  });

  it('SCO-007 AC1: the visible button asks the result again after a cancel', () => {
    const cancelled = reduceTap(stateOf(won()), { type: 'finish-cancel' });
    const reopened = reduceTap(cancelled, { type: 'finish-reopen' });
    expect(finishMatchOpen(reopened)).toBe(true);
  });

  it('SCO-007 AC1: a new winning set asks the result again, even after a cancel of the last one', () => {
    const cancelled = reduceTap(stateOf(won()), { type: 'finish-cancel' });
    // A later list with a newer version and a later sequence number: another winning score.
    const newer = reduceTap(cancelled, { type: 'list', stop: null, seed: listSeed({ version: 5, lastTapSeq: 25 }), fetchedAt: 3 });
    expect(newer.confirmed?.lastTapSeq).toBe(25);
    expect(finishMatchOpen(newer)).toBe(true);
  });

  it('SCO-007 AC1: the finish is sent with the sequence number after the last one and the version the referee sees', () => {
    const started = reduceTap(stateOf(won()), { type: 'finish-start', requestId: 'fin-1' });
    expect(started.finish).toMatchObject({ requestId: 'fin-1', seq: 23, version: 4, sending: false, attempts: 0 });
    expect(finishMatchOpen(started)).toBe(true);
  });

  it('SCO-007 AC1: while the finish is out, no tap, undo or set question is accepted', () => {
    const waiting = waitingFinish();
    expect(waiting.finish?.sending).toBe(true);
    expect(canTap(waiting)).toBe(false);
    expect(reduceTap(waiting, { type: 'tap', side: 'A', requestId: 'tap-x' })).toBe(waiting);
    expect(reduceTap(waiting, { type: 'undo-start', requestId: 'undo-x' })).toBe(waiting);
    expect(reduceTap(waiting, { type: 'finish-cancel' })).toBe(waiting);
  });
});

describe('SCO-007 AC3: the result is stored, or the screen says what is true', () => {
  it('SCO-007 AC3: a stored finish leaves the question and marks the match stored for the list', () => {
    const done = reduceTap(waitingFinish('fin-1'), { type: 'finished', requestId: 'fin-1', reply: finishReply() });
    expect(done.stored).toBe(true);
    expect(done.finish).toBeNull();
    expect(done.notice).toBeNull();
    expect(finishMatchOpen(done)).toBe(false);
    expect(done.confirmed).toMatchObject({ version: 5, lastTapSeq: 23, sets: [2, 0], matchWon: true });
  });

  it('SCO-007 AC3: an answer for another request id than the waiting finish is not shown', () => {
    const waiting = waitingFinish('fin-1');
    expect(reduceTap(waiting, { type: 'finished', requestId: 'other', reply: finishReply() })).toBe(waiting);
  });

  it('SCO-007 AC3: a refusal whose state shows the match completed, with the sets this phone confirmed, proves the result is stored', () => {
    const refused = reduceTap(waitingWithSets('fin-1'), {
      type: 'finish-refused',
      requestId: 'fin-1',
      code: 'INVALID_STATE',
      server: null,
      status: 'completed',
      games: WON_SETS,
      at: 10,
    });
    expect(refused.stored).toBe(true);
    expect(refused.notice).toBeNull();
    expect(refused.stop).toBeNull();
  });

  it('SCO-007 AC3: a refusal that does not show the match completed does not store it: the question closes and does not reopen by itself', () => {
    const refused = reduceTap(waitingFinish('fin-1'), {
      type: 'finish-refused',
      requestId: 'fin-1',
      code: 'STALE_VERSION',
      server: won({ version: 6 }),
      status: 'in_play',
      at: 10,
    });
    expect(refused.stored).toBe(false);
    expect(refused.finish).toBeNull();
    expect(refused.notice).toMatchObject({ kind: 'finish-stale', dropped: 0, finish: true });
    expect(refused.confirmed?.version).toBe(6);
    expect(finishMatchOpen(refused)).toBe(false);
    // The visible button is still there after the hold (canFinish needs the list first).
    const fresh = reduceTap(refused, { type: 'list', stop: null, seed: listSeed({ version: 6 }), fetchedAt: 20 });
    expect(finishMatchOpen(fresh)).toBe(false);
    expect(finishMatchOpen(reduceTap(fresh, { type: 'finish-reopen' }))).toBe(true);
  });

  it('SCO-007 AC3: a refusal without a state, after a lost answer, is unknown: the screen does not say the result is stored', () => {
    let state = waitingFinish('fin-1');
    state = reduceTap(state, { type: 'finish-no-answer', requestId: 'fin-1', at: 5, retryAfterMs: null });
    expect(state.finish?.attempts).toBe(1);
    const refused = reduceTap(state, { type: 'finish-refused', requestId: 'fin-1', code: 'CONFLICT', server: null, status: null, at: 9 });
    expect(refused.stored).toBe(false);
    expect(refused.notice).toMatchObject({ kind: 'finish-unknown', unsure: true, finish: true });
  });

  it('SCO-007 AC3: a lost answer that is followed by a completed state with the same sets is stored', () => {
    let state = waitingWithSets('fin-1');
    state = reduceTap(state, { type: 'finish-no-answer', requestId: 'fin-1', at: 5, retryAfterMs: null });
    const refused = reduceTap(state, { type: 'finish-refused', requestId: 'fin-1', code: 'STALE_VERSION', server: null, status: 'completed', games: WON_SETS, at: 9 });
    expect(refused.stored).toBe(true);
  });

  it('SCO-007 AC3: a walkover that ended the match is not a stored result: a completed state with other sets stops the screen', () => {
    const refused = reduceTap(waitingWithSets('fin-1'), {
      type: 'finish-refused',
      requestId: 'fin-1',
      code: 'INVALID_STATE',
      server: null,
      status: 'completed',
      games: [],
      at: 10,
    });
    expect(refused.stored).toBe(false);
    expect(refused.stop).toBe('invalid');
    expect(refused.notice).toMatchObject({ kind: 'finish-invalid', finish: true });
  });

  it('SCO-007 AC3: a walkover after a lost answer is not a stored result either (the sets differ)', () => {
    let state = waitingWithSets('fin-1');
    state = reduceTap(state, { type: 'finish-no-answer', requestId: 'fin-1', at: 5, retryAfterMs: null });
    const refused = reduceTap(state, { type: 'finish-refused', requestId: 'fin-1', code: 'INVALID_STATE', server: null, status: 'completed', games: [], at: 9 });
    expect(refused.stored).toBe(false);
    expect(refused.stop).toBe('invalid');
  });

  it('SCO-007 AC3: INVALID_STATE without a completed state stops the screen with its notice, and no result is stored', () => {
    const refused = reduceTap(waitingFinish('fin-1'), {
      type: 'finish-refused',
      requestId: 'fin-1',
      code: 'INVALID_STATE',
      server: won({ version: 4 }),
      status: 'in_play',
      at: 10,
    });
    expect(refused.stored).toBe(false);
    expect(refused.stop).toBe('invalid');
    expect(refused.notice).toMatchObject({ kind: 'finish-invalid', finish: true });
  });

  it('SCO-007 AC3: MATCH_LOCKED while the finish waits stops the screen; nothing is stored', () => {
    const refused = reduceTap(waitingFinish('fin-1'), { type: 'finish-refused', requestId: 'fin-1', code: 'MATCH_LOCKED', server: null, status: 'in_play', at: 10 });
    expect(refused.stop).toBe('locked');
    expect(refused.stored).toBe(false);
    expect(refused.notice).toMatchObject({ kind: 'locked', finish: true });
  });

  it('SCO-007 AC3: a list that drops the match while the finish waits does not stop the screen: the same request still waits for its answer', () => {
    const held = reduceTap(waitingFinish('fin-1'), { type: 'list', stop: 'not-found', seed: null, fetchedAt: 4 });
    expect(held.finish?.requestId).toBe('fin-1');
    expect(held.stop).toBeNull();
    expect(held.stored).toBe(false);
    expect(held.notice).toBeNull();
  });

  it('SCO-007 AC3: the list drops the match while the finish answer is out; the answer that comes then stores it and leaves for the list', () => {
    const dropped = reduceTap(waitingFinish('fin-1'), { type: 'list', stop: 'not-found', seed: null, fetchedAt: 4 });
    const stored = reduceTap(dropped, { type: 'finished', requestId: 'fin-1', reply: finishReply() });
    expect(stored.stored).toBe(true);
    expect(stored.notice).toBeNull();
    expect(stored.stop).toBeNull();
  });

  it('SCO-007 AC3: offline for minutes with the finish out, the list comes first without the match; the same request id still gets its answer', () => {
    let state = waitingFinish('fin-1');
    state = reduceTap(state, { type: 'finish-no-answer', requestId: 'fin-1', at: 1_000, retryAfterMs: null });
    state = reduceTap(state, { type: 'finish-no-answer', requestId: 'fin-1', at: 1_000 + 5 * 60_000, retryAfterMs: null });
    state = reduceTap(state, { type: 'list', stop: 'not-found', seed: null, fetchedAt: 1_000 + 6 * 60_000 });
    expect(state.finish?.requestId).toBe('fin-1');
    expect(state.finish?.attempts).toBe(2);
    expect(state.finish?.unansweredSince).toBe(1_000);
    expect(state.stop).toBeNull();
    const stored = reduceTap(state, { type: 'finished', requestId: 'fin-1', reply: finishReply() });
    expect(stored.stored).toBe(true);
  });
});

describe('SCO-007 AC1: every finished set and its points, from one source', () => {
  it('SCO-007 AC1: a confirmed set adds its points to the finished sets, and the sets count is counted from them', () => {
    const before = stateOf(won({ sets: [1, 0], matchWon: false, currentSet: 2, points: [11, 9], games: [{ index: 1, pointsA: 11, pointsB: 5 }] }));
    const confirming = reduceTap(reduceTap(before, { type: 'confirm-start', requestId: 'cf-1' }), { type: 'confirm-sent' });
    const stored = reduceTap(confirming, {
      type: 'set-confirmed',
      requestId: 'cf-1',
      reply: {
        seq: 23,
        version: 5,
        set: { index: 2, pointsA: 11, pointsB: 9, startedAt: null, endedAt: '2026-12-29T10:00:00.000Z' },
        sets: [2, 0],
        matchWon: true,
        next: null,
      },
    });
    expect(stored.confirmed?.games).toEqual([
      { index: 1, pointsA: 11, pointsB: 5 },
      { index: 2, pointsA: 11, pointsB: 9 },
    ]);
    expect(stored.confirmed?.sets).toEqual([2, 0]);
  });

  it('SCO-007 AC1: an undo that reopens the deciding set takes its points back, and the sets count follows them', () => {
    const won2 = stateOf(won({ games: [{ index: 1, pointsA: 11, pointsB: 5 }, { index: 2, pointsA: 11, pointsB: 9 }] }));
    const undoing = reduceTap(reduceTap(won2, { type: 'undo-start', requestId: 'un-1' }), { type: 'undo-sent' });
    const reopened = reduceTap(undoing, {
      type: 'undone',
      requestId: 'un-1',
      reply: { seq: 23, version: 5, currentSet: 2, points: [10, 9], sets: [1, 0], server: 'A', setFinished: false, matchWon: false, reopened: true },
    });
    expect(reopened.confirmed?.games).toEqual([{ index: 1, pointsA: 11, pointsB: 5 }]);
    expect(reopened.confirmed?.sets).toEqual([1, 0]);
  });

  it('SCO-007 AC1: the sets count of a list is counted from its finished sets, so the count and the points cannot disagree', () => {
    const seed = listSeed({ sets: [9, 9], games: [{ index: 1, pointsA: 11, pointsB: 5 }, { index: 2, pointsA: 11, pointsB: 9 }] });
    const state = reduceTap(initialTapState, { type: 'list', stop: null, seed, fetchedAt: 1 });
    expect(state.confirmed?.sets).toEqual([2, 0]);
    expect(state.confirmed?.games).toEqual(seed.games);
  });

  it('SCO-007 AC1: a list without the finished sets (an older reply) gives the count it has and no points', () => {
    const state = reduceTap(initialTapState, { type: 'list', stop: null, seed: listSeed(), fetchedAt: 1 });
    expect(state.confirmed?.sets).toEqual([2, 0]);
    expect(state.confirmed?.games ?? null).toBeNull();
  });
});
