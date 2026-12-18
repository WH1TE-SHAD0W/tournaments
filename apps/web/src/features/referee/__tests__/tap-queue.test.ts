import { describe, it, expect } from 'vitest';
import { canTap, canUndo, confirmedFromMatch, displayed, initialTapState, nextSeq, reduceTap, retryDelayMs, toBestOf, type Refusal, type TapState } from '../tap-queue';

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

  it('SCO-005 AC1: a list with the same version never changes the state while taps wait', () => {
    const s = reduceTap(tapAt(base(), 'A', 'r1'), { type: 'list', stop: null, seed: { version: 4, lastTapSeq: 12, points: [9, 9], sets: [0, 0], currentSet: 1, bestOf: 3 }, fetchedAt: NOW });
    expect(s.confirmed?.points).toEqual([3, 2]);
    expect(s.queue).toHaveLength(1);
    expect(s.notice).toBeNull();
  });

  it('SCO-013 AC3: a list with a newer version drops the waiting taps and shows the server state, with the stale notice', () => {
    // The admin edited the match (version 9): the server's state wins. The list's last seq (10) counts neither waiting tap (seq 11 and 12).
    const s = reduceTap(tapAt(tapAt(base(), 'A', 'r1'), 'B', 'r2'), { type: 'list', stop: null, seed: { version: 9, lastTapSeq: 10, points: [9, 9], sets: [0, 0], currentSet: 1, bestOf: 3 }, fetchedAt: NOW });
    expect(s.confirmed).toMatchObject({ version: 9, lastTapSeq: 10, points: [9, 9] });
    expect(s.queue).toHaveLength(0);
    expect(s.notice).toEqual({ kind: 'stale', dropped: 2 });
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
          { index: 1, pointsA: 11, pointsB: 5 },
          { index: 2, pointsA: 3, pointsB: 11 },
        ],
      }),
    ).toEqual({
      version: 2,
      lastTapSeq: 9,
      points: [4, 1],
      sets: [1, 1],
      games: [
        { index: 1, pointsA: 11, pointsB: 5 },
        { index: 2, pointsA: 3, pointsB: 11 },
      ],
      currentSet: 2,
      bestOf: 5,
      matchWon: false,
    });
  });

  it('the formats are only 3, 5 and 7; any other number is unknown', () => {
    expect([3, 5, 7, 4, 0].map(toBestOf)).toEqual([3, 5, 7, null, null]);
  });
});

// SCO-008 AC1: Undo goes through the tap queue's sequence numbers and its single sender.
const undoReply = (over: Partial<{ seq: number; version: number; points: [number, number]; sets: [number, number]; currentSet: number; reopened: boolean; matchWon: boolean }> = {}) => ({
  seq: over.seq ?? 11,
  version: over.version ?? 4,
  currentSet: over.currentSet ?? 1,
  points: over.points ?? ([2, 2] as [number, number]),
  sets: over.sets ?? ([0, 0] as [number, number]),
  server: 'A' as const,
  setFinished: false,
  matchWon: over.matchWon ?? false,
  reopened: over.reopened ?? false,
});
const startUndo = (state: TapState, id = 'undo-1') => reduceTap(state, { type: 'undo-start', requestId: id });
const undoRefuse = (state: TapState, code: Refusal, server: TapState['confirmed'] = null, at = NOW) =>
  reduceTap(state, { type: 'undo-refused', requestId: 'undo-1', code, server, at });

describe('SCO-008 AC1: Undo is offered only when the score is confirmed and nothing waits, is out, is held or stopped', () => {
  it('SCO-008 AC1: undo is offered on a confirmed score; it stays on for a finished set and a won match', () => {
    expect(canUndo(base())).toBe(true);
    const finishedSet = base({ confirmed: { ...base().confirmed!, points: [11, 3] } });
    expect(canUndo(finishedSet)).toBe(true);
    const won = base({ confirmed: { ...base().confirmed!, sets: [2, 0], matchWon: true } });
    expect(canUndo(won)).toBe(true);
  });

  it('SCO-008 AC1: no undo without a confirmed score, while a tap waits or is out, while held, or when stopped', () => {
    expect(canUndo(initialTapState)).toBe(false);
    expect(canUndo(tapAt(base(), 'A', 'r1'))).toBe(false);
    expect(canUndo({ ...base(), sending: true })).toBe(false);
    expect(canUndo({ ...base(), holdSince: NOW })).toBe(false);
    expect(canUndo({ ...base(), stop: 'locked' })).toBe(false);
    expect(canUndo(startUndo(base()))).toBe(false);
  });

  it('SCO-008 AC1: an undo takes the next seq and the version the screen shows; no tap is accepted while it is out', () => {
    const state = startUndo(base());
    expect(state.undo).toMatchObject({ requestId: 'undo-1', seq: 11, version: 4, sending: false, attempts: 0 });
    expect(canTap(state)).toBe(false);
    expect(tapAt(state, 'A', 'r2').queue).toEqual([]);
  });

  it('SCO-008 AC1: the sequence number of an undo follows a tap that was confirmed', () => {
    const confirmed = reduceTap(tapAt(base(), 'A', 'r1'), { type: 'confirmed', reply: reply(11, [4, 2]) });
    expect(startUndo(confirmed).undo?.seq).toBe(12);
  });
});

describe('SCO-008 AC1: the reply of an applied undo replaces the confirmed state', () => {
  it('SCO-008 AC1: an undo of one point shows the restored score, keeps the version, and says the step was taken back', () => {
    const state = reduceTap(startUndo(base()), { type: 'undo-sent' });
    const next = reduceTap(state, { type: 'undone', requestId: 'undo-1', reply: undoReply({ seq: 11, version: 4, points: [2, 2] }) });
    expect(next.undo).toBeNull();
    expect(next.confirmed).toMatchObject({ version: 4, lastTapSeq: 11, points: [2, 2], sets: [0, 0] });
    expect(next.notice).toEqual({ kind: 'undone', dropped: 0 });
    expect(canTap(next)).toBe(true);
  });

  it('SCO-008 AC1: an undo that reopens a confirmed set raises the version and restores the set number; the next tap uses the raised version', () => {
    const won = base({ confirmed: { version: 6, lastTapSeq: 20, points: [0, 0], sets: [1, 0], currentSet: 2, bestOf: 3, matchWon: false } });
    const state = reduceTap(startUndo(won), { type: 'undo-sent' });
    const next = reduceTap(state, {
      type: 'undone',
      requestId: 'undo-1',
      reply: undoReply({ seq: 21, version: 7, currentSet: 1, points: [10, 9], sets: [0, 0], reopened: true }),
    });
    expect(next.confirmed).toMatchObject({ version: 7, lastTapSeq: 21, currentSet: 1, sets: [0, 0], points: [10, 9] });
    expect(nextSeq(next)).toBe(22);
    // The tap after the undo carries the raised version: the hook sends `confirmed.version`.
    expect(tapAt(next, 'A', 'r3').queue[0]).toMatchObject({ seq: 22 });
    expect(next.confirmed?.version).toBe(7);
  });

  it('SCO-008 AC1: a reply that arrives after the undo was dropped by a list stop changes nothing', () => {
    const stopped = reduceTap(startUndo(base()), { type: 'list', stop: 'not-held', seed: null, fetchedAt: NOW });
    expect(stopped.undo).toBeNull();
    const after = reduceTap(stopped, { type: 'undone', requestId: 'undo-1', reply: undoReply({ points: [1, 1] }) });
    expect(after).toEqual(stopped);
  });
});

describe('SCO-008 AC1, LIV-003 AC3: a lost undo answer keeps its request id, seq and version', () => {
  it('LIV-003 AC3: no answer keeps the undo with its id, seq and version, and counts the attempts', () => {
    const out = reduceTap(startUndo(base()), { type: 'undo-sent' });
    const waiting = reduceTap(out, { type: 'undo-no-answer', requestId: 'undo-1', at: NOW, retryAfterMs: null });
    expect(waiting.undo).toMatchObject({ requestId: 'undo-1', seq: 11, version: 4, sending: false, attempts: 1, unansweredSince: NOW });
    const again = reduceTap(reduceTap(waiting, { type: 'undo-sent' }), { type: 'undo-no-answer', requestId: 'undo-1', at: NOW + 5000, retryAfterMs: 1000 });
    expect(again.undo).toMatchObject({ requestId: 'undo-1', seq: 11, attempts: 2, retryAfterMs: 1000, unansweredSince: NOW });
  });

  it('LIV-003 AC3: a confirmed answer after a lost one is applied once', () => {
    const waiting = reduceTap(reduceTap(startUndo(base()), { type: 'undo-sent' }), { type: 'undo-no-answer', requestId: 'undo-1', at: NOW, retryAfterMs: null });
    const next = reduceTap(reduceTap(waiting, { type: 'undo-sent' }), { type: 'undone', requestId: 'undo-1', reply: undoReply({ points: [2, 2] }) });
    expect(next.undo).toBeNull();
    expect(next.confirmed?.points).toEqual([2, 2]);
  });
});

describe('SCO-008 AC1, SCO-005 AC4: every refusal of an undo says what happened; the screen carries on', () => {
  it('SCO-008 AC1: NOTHING_TO_UNDO says there is nothing to take back, takes the server state and holds until a fresh list', () => {
    const out = reduceTap(startUndo(base()), { type: 'undo-sent' });
    const next = undoRefuse(out, 'NOTHING_TO_UNDO', serverState(10, [0, 0]));
    expect(next.undo).toBeNull();
    expect(next.stop).toBeNull();
    expect(next.notice).toEqual({ kind: 'nothing-to-undo', dropped: 0, undo: true });
    expect(next.confirmed?.points).toEqual([0, 0]);
    expect(next.holdSince).toBe(NOW);
    expect(canUndo(next)).toBe(false);
    expect(canUndo({ ...next, holdSince: null })).toBe(true);
  });

  it('SCO-008 AC1: ORDER_UNKNOWN has its own notice and keeps the screen running', () => {
    const next = undoRefuse(reduceTap(startUndo(base()), { type: 'undo-sent' }), 'ORDER_UNKNOWN');
    expect(next.notice).toEqual({ kind: 'order-unknown', dropped: 0, undo: true });
    expect(next.stop).toBeNull();
  });

  it('SCO-008 AC1: STALE_VERSION and CONFLICT on an undo name the undo, and take the server state', () => {
    const stale = undoRefuse(startUndo(base()), 'STALE_VERSION', serverState(10, [3, 2], 5));
    expect(stale.notice).toEqual({ kind: 'undo-stale', dropped: 0, undo: true });
    expect(stale.confirmed?.version).toBe(5);
    const conflict = undoRefuse(startUndo(base()), 'CONFLICT', serverState(10, [3, 2]));
    expect(conflict.notice).toEqual({ kind: 'undo-conflict', dropped: 0, undo: true });
  });

  it('SCO-008 AC1: an unknown refusal of an undo is named as failed and holds the undo', () => {
    const next = undoRefuse(startUndo(base()), 'OTHER');
    expect(next.notice).toEqual({ kind: 'undo-failed', dropped: 0, undo: true });
    expect(next.holdSince).toBe(NOW);
  });

  it('SCO-008 AC1: INVALID_STATE stops the screen with its notice; MATCH_LOCKED, SESSION and NOT_FOUND stop it too', () => {
    // An undo's INVALID_STATE has its own stop and notice: the match is no longer in play (SCO-008).
    expect(undoRefuse(startUndo(base()), 'INVALID_STATE').stop).toBe('invalid-undo');
    expect(undoRefuse(startUndo(base()), 'INVALID_STATE').notice).toEqual({ kind: 'undo-invalid', dropped: 0, undo: true });
    expect(undoRefuse(startUndo(base()), 'MATCH_LOCKED').stop).toBe('locked');
    expect(undoRefuse(startUndo(base()), 'SESSION').stop).toBe('session');
    expect(undoRefuse(startUndo(base()), 'NOT_FOUND').stop).toBe('not-found');
  });

  it('LIV-003 AC3: a refusal after a lost answer cannot say the undo did not apply: the notice is unknown and says so', () => {
    const waiting = reduceTap(reduceTap(startUndo(base()), { type: 'undo-sent' }), { type: 'undo-no-answer', requestId: 'undo-1', at: NOW, retryAfterMs: null });
    const next = undoRefuse(reduceTap(waiting, { type: 'undo-sent' }), 'NOTHING_TO_UNDO');
    expect(next.notice).toEqual({ kind: 'undo-unknown', dropped: 0, undo: true });
    expect(JSON.stringify(next.notice)).not.toContain('nothing-to-undo');
  });

  it('LIV-003 AC3: a lock lost after a lost undo answer is flagged as unsure for the undo', () => {
    const waiting = reduceTap(reduceTap(startUndo(base()), { type: 'undo-sent' }), { type: 'undo-no-answer', requestId: 'undo-1', at: NOW, retryAfterMs: null });
    const next = undoRefuse(reduceTap(waiting, { type: 'undo-sent' }), 'MATCH_LOCKED');
    expect(next.stop).toBe('locked');
    expect(next.notice).toEqual({ kind: 'locked', dropped: 0, unsure: true, undo: true });
  });

  it('SCO-008 AC1: a list that stops the screen while an undo is out ends the undo and says it may have applied', () => {
    const out = reduceTap(startUndo(base()), { type: 'undo-sent' });
    const next = reduceTap(out, { type: 'list', stop: 'other-holder', seed: null, fetchedAt: NOW });
    expect(next.undo).toBeNull();
    expect(next.stop).toBe('other-holder');
    expect(next.notice).toEqual({ kind: 'stopped', dropped: 0, unsure: true, undo: true });
  });

  it('SCO-008 AC1: a list that comes while an undo is out does not move the confirmed state', () => {
    const out = startUndo(base());
    const next = reduceTap(out, { type: 'list', stop: null, seed: { version: 9, lastTapSeq: 30, points: [9, 9], sets: [1, 1], currentSet: 2, bestOf: 3 }, fetchedAt: NOW });
    expect(next.confirmed?.version).toBe(4);
    expect(next.undo?.version).toBe(4);
  });
});

// SCO-008 AC1: the notices of an undo describe the score until the next tap; an answer for another undo changes nothing.
describe('SCO-008 AC1: a tap clears the undo notices; an answer for another request id is ignored', () => {
  it('SCO-008 AC1: a tap after "Posledný krok bol vrátený." clears that notice; after "Nie je čo vrátiť." too; other notices stay', () => {
    const undone = base({ notice: { kind: 'undone', dropped: 0 } });
    expect(tapAt(undone, 'A', 'r9').notice).toBeNull();
    const nothing = base({ notice: { kind: 'nothing-to-undo', dropped: 0, undo: true } });
    expect(tapAt(nothing, 'A', 'r9').notice).toBeNull();
    const stale = base({ notice: { kind: 'stale', dropped: 0 } });
    expect(tapAt(stale, 'A', 'r9').notice).toEqual({ kind: 'stale', dropped: 0 });
  });

  it('SCO-008 AC1: an applied, no-answer or refused reply for another request id leaves the undo and the score as they were', () => {
    const out = reduceTap(startUndo(base()), { type: 'undo-sent' });
    expect(reduceTap(out, { type: 'undone', requestId: 'other', reply: undoReply({ points: [1, 1] }) })).toEqual(out);
    expect(reduceTap(out, { type: 'undo-no-answer', requestId: 'other', at: NOW, retryAfterMs: null })).toEqual(out);
    expect(reduceTap(out, { type: 'undo-refused', requestId: 'other', code: 'CONFLICT', server: null, at: NOW })).toEqual(out);
  });
});

describe('SCO-013 AC1, LIV-003 AC3: the taps stored before a reload are put back with the first list', () => {
  const seedAt = (version: number, lastTapSeq: number | null, points: [number, number] = [4, 2]) => ({
    version,
    lastTapSeq,
    points,
    sets: [0, 0] as [number, number],
    currentSet: 1,
    bestOf: 3 as const,
  });
  const stored = (...seqs: number[]) => seqs.map((seq) => ({ requestId: `r${seq}`, seq, side: 'A' as const }));

  it('SCO-013 AC1, LIV-003 AC3: a restore drops the taps the list already counts (seq at or below its last)', () => {
    const s = reduceTap(initialTapState, { type: 'restore', taps: stored(6, 7, 8), version: 4, seed: seedAt(4, 7) });
    expect(s.queue.map((tap) => tap.seq)).toEqual([8]);
    expect(s.confirmed).toMatchObject({ version: 4, lastTapSeq: 7 });
    expect(s.notice).toBeNull();
  });

  it('SCO-013 AC1: a restore keeps the taps the list does not count, in order, with their request ids', () => {
    const s = reduceTap(initialTapState, { type: 'restore', taps: stored(7, 8), version: 4, seed: seedAt(4, 6) });
    expect(s.queue).toEqual([
      { requestId: 'r7', seq: 7, side: 'A' },
      { requestId: 'r8', seq: 8, side: 'A' },
    ]);
    expect(nextSeq(s)).toBe(9);
  });

  it('SCO-013 AC3: a restore whose stored version differs from the list drops the taps with the stale notice', () => {
    const s = reduceTap(initialTapState, { type: 'restore', taps: stored(7, 8), version: 3, seed: seedAt(4, 6) });
    expect(s.queue).toHaveLength(0);
    expect(s.confirmed).toMatchObject({ version: 4, points: [4, 2] });
    expect(s.notice).toEqual({ kind: 'stale', dropped: 2 });
  });

  it('SCO-013 AC3: a newer list version while restored taps wait drops them with the stale notice', () => {
    const restored = reduceTap(initialTapState, { type: 'restore', taps: stored(7, 8), version: 4, seed: seedAt(4, 6) });
    expect(restored.queue).toHaveLength(2);
    const s = reduceTap(restored, { type: 'list', stop: null, seed: seedAt(5, 6, [6, 6]), fetchedAt: NOW });
    expect(s.queue).toHaveLength(0);
    expect(s.confirmed).toMatchObject({ version: 5, points: [6, 6] });
    expect(s.notice).toEqual({ kind: 'stale', dropped: 2 });
  });

  it('SCO-013 AC1: with no list yet, a restore keeps the taps and does not show a score', () => {
    const s = reduceTap(initialTapState, { type: 'restore', taps: stored(7), version: 4, seed: null });
    expect(s.queue).toHaveLength(1);
    expect(s.confirmed).toBeNull();
  });
});

describe('SCO-013 AC1, AC2: the not-synced flag is set by a lost answer or a restore, and clears only when every tap is applied', () => {
  it('SCO-013 AC1: a lost answer of a tap sets the flag; a normal tap in flight does not', () => {
    const inFlight = reduceTap(tapAt(base(), 'A', 'r1'), { type: 'sent' });
    expect(inFlight.unsynced).toBe(false);
    const lost = noAnswer(reduceTap(inFlight, { type: 'sent' }));
    expect(lost.unsynced).toBe(true);
  });

  it('SCO-013 AC2: the flag stays on until the last waiting tap is applied', () => {
    let s = noAnswer(tapAt(tapAt(base(), 'A', 'r1'), 'B', 'r2'));
    expect(s.unsynced).toBe(true);
    s = reduceTap(s, { type: 'confirmed', reply: reply(11, [4, 2]) });
    expect(s.queue).toHaveLength(1);
    expect(s.unsynced).toBe(true);
    s = reduceTap(s, { type: 'confirmed', reply: reply(12, [4, 3]) });
    expect(s.queue).toHaveLength(0);
    expect(s.unsynced).toBe(false);
  });
});
