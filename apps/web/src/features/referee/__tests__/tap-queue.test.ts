import { describe, it, expect } from 'vitest';
import { canTap, confirmedFromMatch, displayed, initialTapState, nextSeq, reduceTap, retryDelayMs, type TapState } from '../tap-queue';

// Synthetic: the match is between two made-up players; the model never sees names.
const base = (over: Partial<TapState> = {}): TapState => ({
  ...initialTapState,
  confirmed: { version: 4, lastTapSeq: 10, points: [3, 2], sets: [0, 0], currentSet: 1, matchWon: false },
  ...over,
});

const tapAt = (state: TapState, side: 'A' | 'B', id: string) => reduceTap(state, { type: 'tap', side, requestId: id });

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

describe('SCO-005 AC1, LIV-003 AC1: taps are queued in order with the next sequence number', () => {
  it('LIV-003 AC1: each tap gets lastTapSeq + 1, then one more per queued tap, and its own request id', () => {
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

  it('SCO-005 AC1: a pending tap is shown as pending, never as confirmed points', () => {
    const s = tapAt(tapAt(base(), 'A', 'r1'), 'A', 'r2');
    expect(displayed(s)).toMatchObject({ points: [5, 2], pending: [2, 0] });
    expect(s.confirmed?.points).toEqual([3, 2]);
  });

  it('SCO-005 AC1: no tap is accepted before the server has confirmed a state', () => {
    const s = tapAt(initialTapState, 'A', 'r1');
    expect(s.queue).toHaveLength(0);
  });

  it('LIV-003 AC2: sending is one at a time; a confirmed reply moves the next tap to the head', () => {
    let s = tapAt(tapAt(base(), 'A', 'r1'), 'A', 'r2');
    s = reduceTap(s, { type: 'sent' });
    expect(s.sending).toBe(true);
    s = reduceTap(s, { type: 'confirmed', reply: reply(11, [4, 2]) });
    expect(s.confirmed?.lastTapSeq).toBe(11);
    expect(s.queue.map((t) => t.requestId)).toEqual(['r2']);
    expect(s.sending).toBe(false);
    s = reduceTap(s, { type: 'confirmed', reply: reply(12, [5, 2]) });
    expect(s.queue).toHaveLength(0);
    expect(s.confirmed?.points).toEqual([5, 2]);
  });
});

describe('LIV-003 AC3: a lost answer keeps the same request id and seq', () => {
  it('LIV-003 AC3: no answer keeps the head in the queue with its request id; the attempt counts for the retry delay', () => {
    let s = tapAt(base(), 'A', 'r1');
    s = reduceTap(s, { type: 'sent' });
    s = reduceTap(s, { type: 'no-answer' });
    expect(s.queue).toEqual([{ requestId: 'r1', seq: 11, side: 'A' }]);
    expect(s.attempts).toBe(1);
    expect(s.sending).toBe(false);
    expect(displayed(s).pending).toEqual([1, 0]);
  });

  it('LIV-003 AC3: a confirmed answer after a lost one is applied once and clears the attempts', () => {
    let s = tapAt(base(), 'A', 'r1');
    s = reduceTap(s, { type: 'no-answer' });
    s = reduceTap(s, { type: 'no-answer' });
    s = reduceTap(s, { type: 'confirmed', reply: reply(11, [4, 2]) });
    expect(s.attempts).toBe(0);
    expect(s.queue).toHaveLength(0);
    expect(displayed(s).points).toEqual([4, 2]);
  });

  it('SCO-005 AC1: the retry delay grows and is capped (0, 0.5, 1, 2, 4, 8 s, then 8 s)', () => {
    expect([0, 1, 2, 3, 4, 5, 9].map(retryDelayMs)).toEqual([0, 500, 1000, 2000, 4000, 8000, 8000]);
  });
});

describe('LIV-003 AC2: a refused tap ends the queue and the notice says what counted', () => {
  it('LIV-003 AC2: CONFLICT with the last tap not counted takes the server state and says so', () => {
    let s = tapAt(tapAt(base(), 'A', 'r1'), 'A', 'r2');
    s = reduceTap(s, { type: 'sent' });
    s = reduceTap(s, {
      type: 'refused',
      code: 'CONFLICT',
      server: { version: 4, lastTapSeq: 10, points: [3, 2], sets: [0, 0], currentSet: 1, matchWon: false },
    });
    expect(s.queue).toHaveLength(0);
    expect(s.notice).toEqual({ kind: 'conflict-lost', dropped: 2 });
    expect(displayed(s).points).toEqual([3, 2]);
  });

  it('LIV-003 AC2: CONFLICT where the head had counted says it counted, and only the later taps are dropped', () => {
    const s = reduceTap(
      tapAt(tapAt(base(), 'A', 'r1'), 'A', 'r2'),
      { type: 'refused', code: 'CONFLICT', server: { version: 4, lastTapSeq: 11, points: [4, 2], sets: [0, 0], currentSet: 1, matchWon: false } },
    );
    expect(s.notice).toEqual({ kind: 'conflict-counted', dropped: 1 });
    expect(s.confirmed?.points).toEqual([4, 2]);
  });

  it('SCO-004 AC4: MATCH_LOCKED stops the panels and drops the queue', () => {
    const s = reduceTap(tapAt(base(), 'A', 'r1'), { type: 'refused', code: 'MATCH_LOCKED', server: null });
    expect(s.stop).toBe('locked');
    expect(s.queue).toHaveLength(0);
    expect(canTap(s)).toBe(false);
  });

  it('STALE_VERSION takes the server version and says the taps did not count', () => {
    const s = reduceTap(tapAt(base(), 'A', 'r1'), {
      type: 'refused',
      code: 'STALE_VERSION',
      server: { version: 7, lastTapSeq: 10, points: [3, 2], sets: [0, 0], currentSet: 1, matchWon: false },
    });
    expect(s.confirmed?.version).toBe(7);
    expect(s.notice).toEqual({ kind: 'stale', dropped: 1 });
  });

  it('INVALID_STATE stops the screen; SESSION and NOT_FOUND stop it too; an unknown refusal only notes it', () => {
    expect(reduceTap(base(), { type: 'refused', code: 'INVALID_STATE', server: null }).stop).toBe('invalid');
    expect(reduceTap(base(), { type: 'refused', code: 'SESSION', server: null }).stop).toBe('session');
    expect(reduceTap(base(), { type: 'refused', code: 'NOT_FOUND', server: null }).stop).toBe('not-found');
    const other = reduceTap(tapAt(base(), 'A', 'r1'), { type: 'refused', code: 'OTHER', server: null });
    expect(other.stop).toBeNull();
    expect(other.notice).toEqual({ kind: 'unknown', dropped: 1 });
  });
});

describe('SCO-005 AC4: a finished set or a won match takes no more taps', () => {
  it('SCO-005 AC4: a tap that would finish the set is queued; the next one is refused on the screen', () => {
    let s = base({ confirmed: { version: 4, lastTapSeq: 20, points: [10, 0], sets: [0, 0], currentSet: 1, matchWon: false } });
    s = tapAt(s, 'A', 'r1');
    expect(displayed(s).finished).toBe(true);
    expect(canTap(s)).toBe(false);
    const before = s.queue.length;
    s = tapAt(s, 'A', 'r2');
    expect(s.queue.length).toBe(before);
  });

  it('SCO-005 AC4: a server reply that says the match is won blocks the panels', () => {
    const s = reduceTap(
      reduceTap(base({ confirmed: { version: 4, lastTapSeq: 20, points: [10, 4], sets: [1, 0], currentSet: 2, matchWon: false } }), {
        type: 'tap',
        side: 'A',
        requestId: 'r1',
      }),
      { type: 'confirmed', reply: reply(21, [11, 4], { setFinished: true, matchWon: true, sets: [1, 0] }) },
    );
    expect(displayed(s).matchWon).toBe(true);
    expect(canTap(s)).toBe(false);
  });
});

describe('SCO-004 AC1, AC2: the list seeds the state for the phone that holds the match, never backwards', () => {
  it('LIV-003 AC1: a list seed sets the confirmed state when nothing is pending', () => {
    const s = reduceTap(initialTapState, {
      type: 'list',
      stop: null,
      seed: { version: 3, lastTapSeq: 6, points: [5, 4], sets: [1, 0], currentSet: 2 },
    });
    expect(s.confirmed).toMatchObject({ version: 3, lastTapSeq: 6, points: [5, 4], currentSet: 2 });
    expect(nextSeq(s)).toBe(7);
  });

  it('LIV-003 AC1: an older list never moves the confirmed state back', () => {
    const s = reduceTap(base(), { type: 'list', stop: null, seed: { version: 4, lastTapSeq: 2, points: [0, 0], sets: [0, 0], currentSet: 1 } });
    expect(s.confirmed?.lastTapSeq).toBe(10);
  });

  it('SCO-005 AC1: a list does not change the state while taps are pending', () => {
    const s = reduceTap(tapAt(base(), 'A', 'r1'), { type: 'list', stop: null, seed: { version: 4, lastTapSeq: 12, points: [9, 9], sets: [0, 0], currentSet: 1 } });
    expect(s.confirmed?.points).toEqual([3, 2]);
    expect(s.queue).toHaveLength(1);
  });

  it('SCO-003 AC3, SCO-004 AC2: a stop from the list (not started, another phone holds it) blocks taps', () => {
    const s = reduceTap(base(), { type: 'list', stop: 'other-holder', seed: null });
    expect(canTap(s)).toBe(false);
    expect(s.stop).toBe('other-holder');
  });

  it('LIV-003 AC1: a match with no live row is confirmed as null, not as zero points', () => {
    expect(confirmedFromMatch({ version: 1, live: null, games: [] })).toBeNull();
    expect(
      confirmedFromMatch({
        version: 2,
        live: { currentSet: 2, pointsA: 4, pointsB: 1, lastTapSeq: 9 },
        games: [
          { pointsA: 11, pointsB: 5 },
          { pointsA: 3, pointsB: 11 },
        ],
      }),
    ).toEqual({ version: 2, lastTapSeq: 9, points: [4, 1], sets: [1, 1], currentSet: 2, matchWon: false });
  });
});
