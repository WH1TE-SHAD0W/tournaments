import { describe, it, expect } from 'vitest';
import { canTap, confirmedFromMatch, displayed, initialTapState, nextSeq, reduceTap, retryDelayMs, toBestOf, type Refusal, type TapState } from '../tap-queue';

// Synthetic: the match is between two made-up players; the model never sees names.
const NOW = 1_000_000;
const base = (over: Partial<TapState> = {}): TapState => ({
  ...initialTapState,
  confirmed: { version: 4, lastTapSeq: 10, points: [3, 2], sets: [0, 0], currentSet: 1, bestOf: 3, matchWon: false },
  ...over,
});

const tapAt = (state: TapState, side: 'A' | 'B', id: string) => reduceTap(state, { type: 'tap', side, requestId: id });
const noAnswer = (state: TapState, at = NOW) => reduceTap(state, { type: 'no-answer', at, retryAfterMs: null });
const refuse = (state: TapState, code: Refusal, server: TapState['confirmed'] = null, at = NOW) =>
  reduceTap(state, { type: 'refused', code, server, at });

const reply = (seq: number, points: [number, number], over: Partial<{ version: number; setFinished: boolean; matchWon: boolean; sets: [number, number] }> = {}) => ({
  seq,
  version: over.version ?? 4,
  currentSet: 1,
  points,
  sets: over.sets ?? ([0, 0] as [number, number]),
  server: 'A' as const,
  setFinished: over.setFinished ?? false,
  matchWon: over.matchWon ?? false,
});

const serverState = (lastTapSeq: number, points: [number, number], version = 4) => ({
  version,
  lastTapSeq,
  points,
  sets: [0, 0] as [number, number],
  currentSet: 1,
  bestOf: 3 as const,
  matchWon: false,
});

describe('SCO-005 AC1, LIV-003 AC1: taps are queued in order with the next sequence number', () => {
  it('LIV-003 AC1: each tap gets lastTapSeq + 1, then one more per waiting tap, and its own request id', () => {
    let s = base();
    s = tapAt(s, 'A', 'r1');
    s = tapAt(s, 'A', 'r2');
    s = tapAt(s, 'B', 'r3');
    expect(s.queue.map((t) => [t.requestId, t.seq, t.side])).toEqual([
      ['r1', 11, 'A'],
      ['r2', 12, 'A'],
      ['r3', 13, 'B'],
    ]);
    expect(nextSeq(s)).toBe(14);
  });

  it('SCO-005 AC1: a waiting tap is shown as pending, never as confirmed points', () => {
    const s = tapAt(tapAt(base(), 'A', 'r1'), 'A', 'r2');
    expect(displayed(s)).toMatchObject({ points: [5, 2], pending: [2, 0] });
    expect(s.confirmed?.points).toEqual([3, 2]);
  });

  it('SCO-005 AC1: no tap is accepted before the server has confirmed a state', () => {
    expect(tapAt(initialTapState, 'A', 'r1').queue).toHaveLength(0);
  });

  it('LIV-003 AC2: sending is one at a time; a confirmed reply moves the next tap to the head', () => {
    let s = tapAt(tapAt(base(), 'A', 'r1'), 'A', 'r2');
    s = reduceTap(s, { type: 'sent' });
    expect(s.sending).toBe(true);
    s = reduceTap(s, { type: 'confirmed', reply: reply(11, [4, 2]) });
    expect(s.confirmed?.lastTapSeq).toBe(11);
    expect(s.queue.map((t) => t.requestId)).toEqual(['r2']);
    s = reduceTap(s, { type: 'confirmed', reply: reply(12, [5, 2]) });
    expect(s.queue).toHaveLength(0);
    expect(s.confirmed?.points).toEqual([5, 2]);
  });
});

describe('LIV-003 AC3: a lost answer keeps the same request id and seq, and makes the head ambiguous', () => {
  it('LIV-003 AC3: no answer keeps the head with its request id and marks when the wait began', () => {
    let s = tapAt(base(), 'A', 'r1');
    s = reduceTap(s, { type: 'sent' });
    s = noAnswer(s, NOW);
    expect(s.queue).toEqual([{ requestId: 'r1', seq: 11, side: 'A' }]);
    expect(s.attempts).toBe(1);
    expect(s.sending).toBe(false);
    expect(s.unansweredSince).toBe(NOW);
    expect(displayed(s).pending).toEqual([1, 0]);
    // A second lost answer keeps the first moment: the 30 s hint counts from it.
    expect(noAnswer(s, NOW + 5000).unansweredSince).toBe(NOW);
  });

  it('LIV-003 AC3: a confirmed answer after a lost one is applied once and clears the wait', () => {
    let s = noAnswer(noAnswer(tapAt(base(), 'A', 'r1')));
    s = reduceTap(s, { type: 'confirmed', reply: reply(11, [4, 2]) });
    expect(s.attempts).toBe(0);
    expect(s.unansweredSince).toBeNull();
    expect(displayed(s).points).toEqual([4, 2]);
  });

  it('SCO-005 AC1: the retry delay grows and is capped (0, 0.5, 1, 2, 4, 8 s, then 8 s)', () => {
    expect([0, 1, 2, 3, 4, 5, 9].map(retryDelayMs)).toEqual([0, 500, 1000, 2000, 4000, 8000, 8000]);
  });
});

describe('LIV-003 AC2: a refusal ends the queue; no notice claims a tap was counted unless the server says so', () => {
  it('LIV-003 AC2: CONFLICT on a head that was never sent without an answer: it did not count, so every waiting tap is dropped', () => {
    const s = refuse(tapAt(tapAt(base(), 'A', 'r1'), 'A', 'r2'), 'CONFLICT', serverState(10, [3, 2]));
    expect(s.queue).toHaveLength(0);
    expect(s.notice).toEqual({ kind: 'conflict-lost', dropped: 2 });
    expect(displayed(s).points).toEqual([3, 2]);
  });

  it('LIV-003 AC2: CONFLICT that comes after a lost answer for the head cannot say whether it counted', () => {
    const waiting = noAnswer(tapAt(tapAt(base(), 'A', 'r1'), 'A', 'r2'));
    const s = refuse(waiting, 'CONFLICT', serverState(11, [4, 2]));
    expect(s.notice).toEqual({ kind: 'conflict-unknown', dropped: 1 });
    expect(s.confirmed?.points).toEqual([4, 2]);
  });

  it('LIV-003 AC2: CONFLICT without the server state cannot say whether the tap counted', () => {
    const s = refuse(tapAt(tapAt(base(), 'A', 'r1'), 'A', 'r2'), 'CONFLICT', null);
    expect(s.notice).toEqual({ kind: 'conflict-unknown', dropped: 2 });
  });

  it('SCO-004 AC4: MATCH_LOCKED stops the panels and says how many waiting taps did not count', () => {
    let s = tapAt(tapAt(tapAt(base(), 'A', 'r1'), 'A', 'r2'), 'B', 'r3');
    s = refuse(s, 'MATCH_LOCKED');
    expect(s.stop).toBe('locked');
    expect(s.queue).toHaveLength(0);
    expect(s.notice).toEqual({ kind: 'locked', dropped: 3 });
    expect(canTap(s)).toBe(false);
  });

  it('STALE_VERSION takes the server version, says the taps did not count, and holds the taps until the list is fresh', () => {
    const s = refuse(tapAt(base(), 'A', 'r1'), 'STALE_VERSION', serverState(10, [3, 2], 7), NOW);
    expect(s.confirmed?.version).toBe(7);
    expect(s.notice).toEqual({ kind: 'stale', dropped: 1 });
    expect(s.holdSince).toBe(NOW);
    expect(canTap(s)).toBe(false);
    // A list fetched before the refusal does not end the hold; one fetched after it does.
    expect(reduceTap(s, { type: 'list', stop: null, seed: null, fetchedAt: NOW - 1 }).holdSince).toBe(NOW);
    expect(canTap(reduceTap(s, { type: 'list', stop: null, seed: null, fetchedAt: NOW + 1 }))).toBe(true);
  });

  it('INVALID_STATE stops the screen with its notice; SESSION and NOT_FOUND stop it too, each with the dropped count', () => {
    const waiting = tapAt(tapAt(base(), 'A', 'r1'), 'A', 'r2');
    expect(refuse(waiting, 'INVALID_STATE')).toMatchObject({ stop: 'invalid', notice: { kind: 'invalid', dropped: 2 } });
    expect(refuse(waiting, 'SESSION')).toMatchObject({ stop: 'session', notice: { kind: 'session', dropped: 2 } });
    expect(refuse(waiting, 'NOT_FOUND')).toMatchObject({ stop: 'not-found', notice: { kind: 'not-found', dropped: 2 } });
  });

  it('an unknown refusal only notes it, holds the taps until the list is fresh, and does not stop the screen', () => {
    const s = refuse(tapAt(base(), 'A', 'r1'), 'OTHER');
    expect(s.stop).toBeNull();
    expect(s.notice).toEqual({ kind: 'unknown', dropped: 1 });
    expect(canTap(s)).toBe(false);
  });

  it('SCO-004 AC2: a list that still shows this phone as holder does not undo a lock another phone took over', () => {
    const locked = refuse(tapAt(base(), 'A', 'r1'), 'MATCH_LOCKED');
    const s = reduceTap(locked, { type: 'list', stop: null, seed: null, fetchedAt: NOW });
    expect(s.stop).toBe('locked');
    expect(canTap(s)).toBe(false);
  });

  it('a list stop while taps wait ends them with a notice that counts them', () => {
    const s = reduceTap(tapAt(base(), 'A', 'r1'), { type: 'list', stop: 'other-holder', seed: null, fetchedAt: NOW });
    expect(s.stop).toBe('other-holder');
    expect(s.queue).toHaveLength(0);
    expect(s.notice).toEqual({ kind: 'stopped', dropped: 1 });
  });
});

describe('SCO-005 AC4, SCO-007 AC1: a finished set or a won match takes no more taps', () => {
  it('SCO-005 AC4: a tap that finishes the set is accepted; the next one is refused on the screen', () => {
    let s = base({ confirmed: { version: 4, lastTapSeq: 20, points: [10, 0], sets: [0, 0], currentSet: 1, bestOf: 3, matchWon: false } });
    s = tapAt(s, 'A', 'r1');
    expect(displayed(s).finished).toBe(true);
    expect(canTap(s)).toBe(false);
    const before = s.queue.length;
    s = tapAt(s, 'A', 'r2');
    expect(s.queue.length).toBe(before);
  });

  it('SCO-007 AC1: a finished set that would win the match is "won" on the screen, without a reply', () => {
    const s = base({ confirmed: { version: 4, lastTapSeq: 20, points: [10, 4], sets: [1, 0], currentSet: 2, bestOf: 3, matchWon: false } });
    const shown = displayed(tapAt(s, 'A', 'r1'));
    expect(shown).toMatchObject({ finished: true, matchWon: true });
  });

  it('SCO-007 AC1: sets already won by the format are a won match, after a reload too', () => {
    const s = base({ confirmed: { version: 4, lastTapSeq: 20, points: [0, 0], sets: [2, 0], currentSet: 3, bestOf: 3, matchWon: false } });
    expect(displayed(s).matchWon).toBe(true);
    expect(canTap(s)).toBe(false);
  });

  it('SCO-006 AC3: a server reply that says the match is won blocks the panels', () => {
    let s = base({ confirmed: { version: 4, lastTapSeq: 20, points: [10, 4], sets: [1, 0], currentSet: 2, bestOf: 3, matchWon: false } });
    s = tapAt(s, 'A', 'r1');
    s = reduceTap(s, { type: 'confirmed', reply: reply(21, [11, 4], { setFinished: true, matchWon: true, sets: [1, 0] }) });
    expect(displayed(s).matchWon).toBe(true);
    expect(canTap(s)).toBe(false);
  });
});

describe('SCO-004 AC1, AC2, SCO-003 AC3: the list seeds the state only when it is not older, and never over waiting taps', () => {
  it('LIV-003 AC1: a seed sets the confirmed state when nothing waits', () => {
    const s = reduceTap(initialTapState, {
      type: 'list',
      stop: null,
      seed: { version: 3, lastTapSeq: 6, points: [5, 4], sets: [1, 0], currentSet: 2, bestOf: 3 },
      fetchedAt: NOW,
    });
    expect(s.confirmed).toMatchObject({ version: 3, lastTapSeq: 6, points: [5, 4], currentSet: 2, bestOf: 3 });
    expect(nextSeq(s)).toBe(7);
  });

  it('LIV-003 AC1: a list with a lower version is not accepted', () => {
    const s = reduceTap(base(), { type: 'list', stop: null, seed: { version: 3, lastTapSeq: 99, points: [9, 9], sets: [0, 0], currentSet: 1, bestOf: 3 }, fetchedAt: NOW });
    expect(s.confirmed).toMatchObject({ version: 4, lastTapSeq: 10, points: [3, 2] });
  });

  it('LIV-003 AC1: the same version with a lower seq is not accepted; a higher one is', () => {
    const lower = reduceTap(base(), { type: 'list', stop: null, seed: { version: 4, lastTapSeq: 2, points: [0, 0], sets: [0, 0], currentSet: 1, bestOf: 3 }, fetchedAt: NOW });
    expect(lower.confirmed?.lastTapSeq).toBe(10);
    const higher = reduceTap(base(), { type: 'list', stop: null, seed: { version: 4, lastTapSeq: 12, points: [5, 2], sets: [0, 0], currentSet: 1, bestOf: 3 }, fetchedAt: NOW });
    expect(higher.confirmed?.lastTapSeq).toBe(12);
  });

  it('SCO-005 AC1: a list never changes the state while taps wait', () => {
    const s = reduceTap(tapAt(base(), 'A', 'r1'), { type: 'list', stop: null, seed: { version: 9, lastTapSeq: 12, points: [9, 9], sets: [0, 0], currentSet: 1, bestOf: 3 }, fetchedAt: NOW });
    expect(s.confirmed?.points).toEqual([3, 2]);
    expect(s.queue).toHaveLength(1);
  });

  it('SCO-004 AC2: another phone\'s list (no seq) moves the score forward for the same or a newer version, never back', () => {
    const newer = reduceTap(base(), { type: 'list', stop: 'other-holder', seed: { version: 5, lastTapSeq: null, points: [7, 6], sets: [0, 0], currentSet: 1, bestOf: 3 }, fetchedAt: NOW });
    expect(newer.stop).toBe('other-holder');
    expect(newer.confirmed).toMatchObject({ version: 5, points: [7, 6], lastTapSeq: 10 });
    const older = reduceTap(newer, { type: 'list', stop: 'other-holder', seed: { version: 4, lastTapSeq: null, points: [0, 0], sets: [0, 0], currentSet: 1, bestOf: 3 }, fetchedAt: NOW });
    expect(older.confirmed?.points).toEqual([7, 6]);
  });

  it('SCO-003 AC3: a stop from the list (not started, another phone holds it) blocks taps', () => {
    const s = reduceTap(base(), { type: 'list', stop: 'other-holder', seed: null, fetchedAt: NOW });
    expect(canTap(s)).toBe(false);
    expect(s.stop).toBe('other-holder');
  });

  it('LIV-003 AC1: a match with no live row is confirmed as null, not as zero points', () => {
    expect(confirmedFromMatch({ version: 1, bestOf: 3, live: null, games: [] })).toBeNull();
    expect(
      confirmedFromMatch({
        version: 2,
        bestOf: 5,
        live: { currentSet: 2, pointsA: 4, pointsB: 1, lastTapSeq: 9 },
        games: [
          { pointsA: 11, pointsB: 5 },
          { pointsA: 3, pointsB: 11 },
        ],
      }),
    ).toEqual({ version: 2, lastTapSeq: 9, points: [4, 1], sets: [1, 1], currentSet: 2, bestOf: 5, matchWon: false });
  });

  it('the formats are only 3, 5 and 7; any other number is unknown', () => {
    expect([3, 5, 7, 4, 0].map(toBestOf)).toEqual([3, 5, 7, null, null]);
  });
});
