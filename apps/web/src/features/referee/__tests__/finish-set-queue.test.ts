import { describe, it, expect } from 'vitest';
import {
  canConfirm,
  canTap,
  canUndo,
  displayed,
  finishPromptOpen,
  initialTapState,
  isSetToConfirm,
  reduceTap,
  type Confirmed,
  type ConfirmReply,
  type Refusal,
  type TapState,
  type UndoReply,
} from '../tap-queue';

// SCO-006 (the question that finishes a set, its confirm and its refusals) on the pure reducer, with the same sender
// and sequence numbers as taps and undo (SCO-008, LIV-003).

const NOW = 1_000;
const confirmedAt = (over: Partial<Confirmed> = {}): Confirmed => ({
  version: 4,
  lastTapSeq: 20,
  points: [11, 9],
  sets: [0, 0],
  currentSet: 1,
  bestOf: 3,
  matchWon: false,
  ...over,
});
/** A confirmed state whose set is finished (11:9) unless `over` says otherwise. */
const base = (over: Partial<TapState> = {}): TapState => ({ ...initialTapState, confirmed: confirmedAt(), ...over });

const confirmStart = (state: TapState, requestId = 'confirm-1') => reduceTap(state, { type: 'confirm-start', requestId });
const confirmRefuse = (state: TapState, code: Refusal, server: Confirmed | null = null, at = NOW) =>
  reduceTap(state, { type: 'confirm-refused', requestId: 'confirm-1', code, server, at });

const confirmReply = (over: Partial<ConfirmReply> = {}): ConfirmReply => ({
  seq: 21,
  version: 5,
  set: { index: 1, pointsA: 11, pointsB: 9, startedAt: null, endedAt: '2026-12-29T10:00:00.000Z' },
  sets: [1, 0],
  matchWon: false,
  next: { currentSet: 2, points: [0, 0], server: 'A' },
  ...over,
});

describe('SCO-006 AC1: the question opens by itself only for a finished confirmed score that is not stored', () => {
  it('SCO-006 AC1: a finished confirmed score opens the question at once, and so does a reload with it', () => {
    expect(isSetToConfirm(base())).toBe(true);
    expect(finishPromptOpen(base())).toBe(true);
    expect(finishPromptOpen(initialTapState)).toBe(false);
  });

  it('SCO-006 AC1: a waiting tap that would finish the set does not open the question; the confirmed 10:9 is not finished', () => {
    const s = base({
      confirmed: confirmedAt({ points: [10, 9] }),
      queue: [{ requestId: 'r1', seq: 21, side: 'A' }],
      sending: true,
    });
    expect(displayed(s).finished).toBe(true);
    expect(finishPromptOpen(s)).toBe(false);
    expect(isSetToConfirm(s)).toBe(false);
  });

  it('SCO-006 AC1: a score that is stored as won (the sets reach the format) never asks the set again', () => {
    expect(finishPromptOpen(base({ confirmed: confirmedAt({ sets: [2, 0] }) }))).toBe(false);
    expect(finishPromptOpen(base({ confirmed: confirmedAt({ matchWon: true }) }))).toBe(false);
  });

  it('SCO-006 AC1: a stopped or held screen does not ask; nothing is asked while an undo is out', () => {
    expect(finishPromptOpen(base({ stop: 'locked' }))).toBe(false);
    expect(finishPromptOpen(base({ holdSince: NOW }))).toBe(false);
    expect(finishPromptOpen(base({ undo: { requestId: 'u', seq: 21, version: 4, sending: true, attempts: 0, retryAfterMs: null, unansweredSince: null } }))).toBe(false);
  });

  it('SCO-006 AC3: a cancel keeps the set open and does not reopen the question for that score; a list fetched after it changes nothing', () => {
    const cancelled = reduceTap(base(), { type: 'prompt-cancel' });
    expect(finishPromptOpen(cancelled)).toBe(false);
    const refetched = reduceTap(cancelled, {
      type: 'list',
      stop: null,
      seed: { version: 4, lastTapSeq: 20, points: [11, 9], sets: [0, 0], currentSet: 1, bestOf: 3 },
      fetchedAt: NOW + 1,
    });
    expect(finishPromptOpen(refetched)).toBe(false);
  });

  it('SCO-006 AC3: after a cancel the question is still a finished set: no tap is taken, Undo works, and the visible button opens it again', () => {
    const cancelled = reduceTap(base(), { type: 'prompt-cancel' });
    expect(canTap(cancelled)).toBe(false);
    expect(canUndo(cancelled)).toBe(true);
    expect(canConfirm(cancelled)).toBe(true);
    expect(finishPromptOpen(reduceTap(cancelled, { type: 'prompt-open' }))).toBe(true);
  });

  it('SCO-006 AC3: a cancel is ignored while the confirm is out (the question says it waits)', () => {
    const waiting = confirmStart(base());
    expect(reduceTap(waiting, { type: 'prompt-cancel' })).toBe(waiting);
    expect(finishPromptOpen(waiting)).toBe(true);
  });

  it('SCO-006 AC3: the question opens again for the next finished set after a tap, and again after an undo finishes the set anew', () => {
    const cancelled = reduceTap(base(), { type: 'prompt-cancel' });
    // Undo of the last point (seq 21), then the point again: a finished score with a new seq.
    const undone = reduceTap(
      { ...cancelled, undo: { requestId: 'u', seq: 21, version: 4, sending: false, attempts: 0, retryAfterMs: null, unansweredSince: null } },
      {
        type: 'undone',
        requestId: 'u',
        reply: { seq: 21, version: 4, currentSet: 1, points: [10, 9], sets: [0, 0], server: 'A', setFinished: false, matchWon: false, reopened: false },
      },
    );
    expect(finishPromptOpen(undone)).toBe(false);
    const finishedAgain = reduceTap(
      { ...undone, queue: [{ requestId: 't', seq: 22, side: 'A' }] },
      { type: 'confirmed', reply: { seq: 22, version: 4, currentSet: 1, points: [11, 9], sets: [0, 0], server: 'A', setFinished: true, matchWon: false } },
    );
    expect(finishPromptOpen(finishedAgain)).toBe(true);
  });
});

describe('SCO-006 AC2: the confirm takes the next seq and the version on screen, and nothing else is out with it', () => {
  it('SCO-006 AC2: a confirm starts with the next seq and the version the screen shows, and is only possible for an unstored finished set', () => {
    const s = confirmStart(base());
    expect(s.confirm).toMatchObject({ requestId: 'confirm-1', seq: 21, version: 4, sending: false });
    expect(canConfirm(base({ confirmed: confirmedAt({ points: [10, 9] }) }))).toBe(false);
    expect(confirmStart(base({ confirmed: confirmedAt({ points: [10, 9] }) })).confirm).toBeNull();
  });

  it('SCO-006 AC2: while the confirm is out no tap is accepted and Undo is off', () => {
    const s = confirmStart(base());
    expect(canTap(s)).toBe(false);
    expect(canUndo(s)).toBe(false);
    expect(reduceTap(s, { type: 'tap', side: 'A', requestId: 'x' })).toBe(s);
    expect(reduceTap(s, { type: 'undo-start', requestId: 'y' })).toBe(s);
    expect(reduceTap(s, { type: 'confirm-start', requestId: 'z' })).toBe(s);
  });

  it('SCO-006 AC2: a second confirm or an undo cannot start while the confirm is out or sending', () => {
    const sent = reduceTap(confirmStart(base()), { type: 'confirm-sent' });
    expect(sent.confirm?.sending).toBe(true);
    expect(reduceTap(sent, { type: 'undo-start', requestId: 'u' })).toBe(sent);
  });

  it('SCO-006 AC2: a lost answer keeps the same request id and seq, and counts the attempt', () => {
    const lost = reduceTap(reduceTap(confirmStart(base()), { type: 'confirm-sent' }), { type: 'confirm-no-answer', requestId: 'confirm-1', at: NOW, retryAfterMs: null });
    expect(lost.confirm).toMatchObject({ requestId: 'confirm-1', seq: 21, sending: false, attempts: 1, unansweredSince: NOW });
  });

  it('SCO-006 AC2: an answer for another request id is ignored', () => {
    const s = confirmStart(base());
    expect(reduceTap(s, { type: 'confirm-no-answer', requestId: 'other', at: NOW, retryAfterMs: null })).toBe(s);
    expect(reduceTap(s, { type: 'set-confirmed', requestId: 'other', reply: confirmReply() })).toBe(s);
  });
});

describe('SCO-006 AC2: the reply replaces the confirmed state: sets, points at 0:0, the next set number, the raised version', () => {
  it('SCO-006 AC2: a confirmed set opens the next set at 0:0 with the raised version, and says the set is stored', () => {
    const s = reduceTap(confirmStart(base()), { type: 'set-confirmed', requestId: 'confirm-1', reply: confirmReply() });
    expect(s.confirm).toBeNull();
    expect(s.confirmed).toEqual({ version: 5, lastTapSeq: 21, points: [0, 0], sets: [1, 0], games: null, currentSet: 2, bestOf: 3, matchWon: false });
    expect(s.notice).toEqual({ kind: 'set-confirmed', dropped: 0, confirm: true });
    expect(finishPromptOpen(s)).toBe(false);
    expect(canTap(s)).toBe(true);
  });

  it('SCO-006 AC2: the set that wins the match opens no next set: the points stay on the live row and the match is stored as won', () => {
    const won = reduceTap(
      confirmStart(base({ confirmed: confirmedAt({ sets: [1, 0], currentSet: 2 }) })),
      { type: 'set-confirmed', requestId: 'confirm-1', reply: confirmReply({ sets: [2, 0], matchWon: true, next: null, set: { index: 2, pointsA: 11, pointsB: 9, startedAt: null, endedAt: '2026-12-29T10:00:00.000Z' } }) },
    );
    expect(won.confirmed).toMatchObject({ points: [11, 9], sets: [2, 0], currentSet: 2, matchWon: true });
    expect(displayed(won).matchWon).toBe(true);
    expect(canTap(won)).toBe(false);
    expect(finishPromptOpen(won)).toBe(false);
  });

  it('SCO-006 AC2: a reply that is not newer than the confirmed state does not replace it', () => {
    const s = confirmStart(base());
    const same = reduceTap(s, { type: 'set-confirmed', requestId: 'confirm-1', reply: confirmReply({ seq: 20 }) });
    expect(same.confirmed).toEqual(base().confirmed);
  });
});

describe('SCO-006 AC2: a refused or lost confirm says what happened, and never claims more than the server shows', () => {
  it('SCO-006 AC2: STALE_VERSION keeps the set open, holds the taps and says the set is not stored', () => {
    const s = confirmRefuse(reduceTap(confirmStart(base()), { type: 'confirm-sent' }), 'STALE_VERSION');
    expect(s.confirm).toBeNull();
    expect(s.confirmed).toEqual(base().confirmed);
    expect(s.holdSince).toBe(NOW);
    expect(s.notice).toEqual({ kind: 'confirm-stale', dropped: 0, confirm: true });
    expect(s.promptCancelledSeq).toBe(20);
    expect(finishPromptOpen(s)).toBe(false);
  });

  it('SCO-006 AC2: CONFLICT with the server state showing the set not stored says the set did not count', () => {
    const s = confirmRefuse(reduceTap(confirmStart(base()), { type: 'confirm-sent' }), 'CONFLICT', confirmedAt({ version: 4 }));
    expect(s.notice).toEqual({ kind: 'confirm-conflict', dropped: 0, confirm: true });
  });

  it('SCO-006 AC2: CONFLICT whose server state shows the set stored is the set stored, not a refusal', () => {
    const stored = confirmedAt({ version: 5, lastTapSeq: 21, points: [0, 0], sets: [1, 0], currentSet: 2 });
    const s = confirmRefuse(reduceTap(confirmStart(base()), { type: 'confirm-sent' }), 'CONFLICT', stored);
    expect(s.confirmed).toEqual(stored);
    expect(s.notice).toEqual({ kind: 'set-confirmed', dropped: 0, confirm: true });
  });

  it('SCO-006 AC2: a lost answer and then a refusal with no server state cannot say whether the set was stored', () => {
    const lost = reduceTap(reduceTap(confirmStart(base()), { type: 'confirm-sent' }), { type: 'confirm-no-answer', requestId: 'confirm-1', at: NOW, retryAfterMs: null });
    const s = confirmRefuse(reduceTap(lost, { type: 'confirm-sent' }), 'CONFLICT', null);
    expect(s.notice).toEqual({ kind: 'confirm-unknown', dropped: 0, confirm: true });
  });

  it('SCO-006 AC2: INVALID_STATE says the set cannot be stored now and shows the server score', () => {
    const s = confirmRefuse(confirmStart(base()), 'INVALID_STATE', confirmedAt({ points: [10, 9] }));
    expect(s.notice).toEqual({ kind: 'confirm-invalid', dropped: 0, confirm: true });
    expect(s.confirmed?.points).toEqual([10, 9]);
    expect(s.stop).toBeNull();
  });

  it('SCO-006 AC2: any other refusal says the set was not confirmed, with no claim that it was', () => {
    const s = confirmRefuse(confirmStart(base()), 'OTHER');
    expect(s.notice).toEqual({ kind: 'confirm-failed', dropped: 0, confirm: true });
  });

  it('SCO-004 AC4: MATCH_LOCKED stops the panels and says the other phone took the match over', () => {
    const s = confirmRefuse(confirmStart(base()), 'MATCH_LOCKED');
    expect(s.stop).toBe('locked');
    expect(s.confirm).toBeNull();
    expect(s.notice).toEqual({ kind: 'locked', dropped: 0, confirm: true });
  });

  it('SCO-005 AC4: a 401 on the confirm shows the session notice', () => {
    const s = confirmRefuse(confirmStart(base()), 'SESSION');
    expect(s.stop).toBe('session');
    expect(s.notice).toMatchObject({ kind: 'session', confirm: true });
  });

  it('SCO-004 AC4: MATCH_LOCKED takes the server state and still stops the panels, even when that state shows the set stored', () => {
    const stored = confirmedAt({ version: 5, lastTapSeq: 21, points: [0, 0], sets: [1, 0], currentSet: 2 });
    const s = confirmRefuse(confirmStart(base()), 'MATCH_LOCKED', stored);
    expect(s.stop).toBe('locked');
    expect(s.confirm).toBeNull();
    expect(s.confirmed).toEqual(stored);
    expect(s.notice).toEqual({ kind: 'locked', dropped: 0, confirm: true });
  });

  it('SCO-006 AC2: INVALID_STATE with a state that shows the set stored does not say the set was stored', () => {
    const stored = confirmedAt({ version: 5, lastTapSeq: 21, points: [0, 0], sets: [1, 0], currentSet: 2 });
    const s = confirmRefuse(confirmStart(base()), 'INVALID_STATE', stored);
    expect(s.notice).toEqual({ kind: 'confirm-invalid', dropped: 0, confirm: true });
    expect(s.stop).toBeNull();
    expect(s.confirmed).toEqual(stored);
  });

  it('SCO-006 AC2: a list that stops the screen while the confirm waits ends it; the notice says it may have been stored when the answer was lost', () => {
    const lost = reduceTap(reduceTap(confirmStart(base()), { type: 'confirm-sent' }), { type: 'confirm-no-answer', requestId: 'confirm-1', at: NOW, retryAfterMs: null });
    const s = reduceTap(lost, { type: 'list', stop: 'not-held', seed: null, fetchedAt: NOW + 1 });
    expect(s.confirm).toBeNull();
    expect(s.stop).toBe('not-held');
    expect(s.notice).toEqual({ kind: 'stopped', dropped: 0, unsure: true, confirm: true });
  });

  it('SCO-006 AC2: a refusal ends the confirm and the screen is not left with a dead question: the visible button is there after the list', () => {
    const refused = confirmRefuse(confirmStart(base()), 'STALE_VERSION');
    expect(refused.holdSince).not.toBeNull();
    const fresh = reduceTap(refused, { type: 'list', stop: null, seed: null, fetchedAt: NOW + 1 });
    expect(fresh.holdSince).toBeNull();
    expect(canConfirm(fresh)).toBe(true);
  });
});

describe('SCO-008 AC1 with SCO-006: an undo of a confirmed set reopens it, and the question and the numbers stay right', () => {
  const undoOf = (state: TapState, reply: Partial<UndoReply>): TapState => {
    const started = reduceTap(state, { type: 'undo-start', requestId: 'u-1' });
    return reduceTap(started, {
      type: 'undone',
      requestId: 'u-1',
      reply: { seq: 22, version: 6, currentSet: 1, points: [11, 9], sets: [0, 0], server: 'A', setFinished: true, matchWon: false, reopened: true, ...reply },
    });
  };

  it('SCO-008 AC1: undo after a confirmed set gives the finished score again: the question opens and the set number and the sets are the reopened ones', () => {
    const confirmed = reduceTap(confirmStart(base()), { type: 'set-confirmed', requestId: 'confirm-1', reply: confirmReply() });
    const reopened = undoOf(confirmed, {});
    expect(reopened.confirmed).toEqual({ version: 6, lastTapSeq: 22, points: [11, 9], sets: [0, 0], games: null, currentSet: 1, bestOf: 3, matchWon: false });
    expect(finishPromptOpen(reopened)).toBe(true);
    expect(canTap(reopened)).toBe(false);
  });

  it('SCO-008 AC1: undo that reopens the deciding set is not stored as a won match: the question opens again for it', () => {
    const wonState = base({ confirmed: confirmedAt({ sets: [1, 0], currentSet: 2 }) });
    const reopened = undoOf(wonState, { currentSet: 2, sets: [1, 0], matchWon: true });
    expect(reopened.confirmed?.matchWon).toBe(false);
    expect(finishPromptOpen(reopened)).toBe(true);
  });
});

describe('SCO-006 AC1: the reload and a stored won score', () => {
  it('SCO-006 AC1: a reload with a finished, unconfirmed set asks at once (no cancel has been made yet)', () => {
    expect(finishPromptOpen(base())).toBe(true);
    expect(canConfirm(base())).toBe(true);
  });
});
