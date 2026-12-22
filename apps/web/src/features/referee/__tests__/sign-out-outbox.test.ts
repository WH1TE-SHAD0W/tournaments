// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDeviceId } from '../../../lib/device';
import {
  clearDiscardedNotice,
  discardWaiting,
  peekDiscardedNotice,
  registerScoringScreen,
  resetSignOutOutbox,
  sendBeforeSignOut,
  SIGN_OUT_SEND_LIMIT_MS,
  trackRequest,
} from '../sign-out-outbox';
import { readStoredTaps, tapStoreKey, writeStoredTaps } from '../tap-store';

// SCO-013 items 5 to 7 (#1443): what a sign-out sends first, how long it waits and what it discards. The transport is
// a fake `fetch`; the store is the browser's localStorage (jsdom).

const fetchMock = vi.fn();
const answer = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, headers: new Headers(), json: async () => body });
const tapOk = (seq: number, version: number) =>
  answer(200, { tap: { seq, version, currentSet: 1, points: [seq, 0], sets: [0, 0], server: 'A', setFinished: false, matchWon: false } });
const offline = () => new TypeError('network lost');
const sent = () => fetchMock.mock.calls.map((call) => ({
  url: String(call[0]),
  id: (call[1] as { headers: Record<string, string> }).headers['X-Request-ID'],
  body: JSON.parse((call[1] as { body: string }).body) as { seq: number; version: number },
}));
const store = (matchId: string, version: number, ids: string[]) =>
  writeStoredTaps(localStorage, tapStoreKey(matchId, getDeviceId()), { version, taps: ids.map((requestId, i) => ({ requestId, seq: i + 1, side: 'A' as const })) });
const stored = (matchId: string) => readStoredTaps(localStorage, tapStoreKey(matchId, getDeviceId()));

beforeEach(() => {
  localStorage.clear();
  resetSignOutOutbox();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('SCO-013 item 5: a sign-out sends what waits first', () => {
  it('SCO-013 AC5: the stored taps of a match not on screen go out in order with their request ids, each on the version the last answer gave; the store is then empty', async () => {
    store('m-left', 4, ['req-1', 'req-2']);
    fetchMock.mockResolvedValueOnce(tapOk(1, 5)).mockResolvedValueOnce(tapOk(2, 6));
    await sendBeforeSignOut();
    expect(sent().map((s) => [s.url.endsWith('/api/referee/matches/m-left/tap'), s.id, s.body.seq, s.body.version])).toEqual([
      [true, 'req-1', 1, 4],
      [true, 'req-2', 2, 5],
    ]);
    expect(stored('m-left')).toBeNull();
    expect(discardWaiting()).toBe(0);
  });

  it('SCO-013 AC5: a lost answer is sent again with the same request id; a refusal stops that match, and what is left is discarded after the sign-out', async () => {
    vi.useFakeTimers();
    store('m-left', 4, ['req-1', 'req-2']);
    fetchMock.mockRejectedValueOnce(offline()).mockResolvedValueOnce(tapOk(1, 5)).mockResolvedValueOnce(answer(409, { code: 'MATCH_LOCKED' }));
    const done = sendBeforeSignOut();
    await vi.advanceTimersByTimeAsync(SIGN_OUT_SEND_LIMIT_MS);
    await done;
    expect(sent().map((s) => s.id)).toEqual(['req-1', 'req-1', 'req-2']);
    expect(stored('m-left')?.taps.map((t) => t.requestId)).toEqual(['req-2']);
    // the count only decides the warning: the refused tap is counted as refused and as still stored
    expect(discardWaiting()).toBeGreaterThan(0);
    expect(stored('m-left')).toBeNull();
  });

  it('SCO-013 AC5: the sign-out waits for a scoring request that is still out, and goes on once it is answered', async () => {
    vi.useFakeTimers();
    let answerIt: () => void = () => undefined;
    void trackRequest(new Promise<void>((resolve) => (answerIt = resolve)));
    let finished = false;
    void sendBeforeSignOut().then(() => (finished = true));
    await vi.advanceTimersByTimeAsync(3_000);
    expect(finished).toBe(false);
    answerIt();
    await vi.advanceTimersByTimeAsync(200);
    expect(finished).toBe(true);
    expect(discardWaiting()).toBe(0);
  });

  it('SCO-013 AC7: sending and waiting stop after 10 s in all; a request still out then counts as not sent', async () => {
    vi.useFakeTimers();
    void trackRequest(new Promise(() => undefined));
    let finished = false;
    void sendBeforeSignOut().then(() => (finished = true));
    await vi.advanceTimersByTimeAsync(SIGN_OUT_SEND_LIMIT_MS - 200);
    expect(finished).toBe(false);
    await vi.advanceTimersByTimeAsync(300);
    expect(finished).toBe(true);
    expect(discardWaiting()).toBeGreaterThan(0);
  });

  it('SCO-013 AC7: fully offline the stored taps are tried until the 10 s limit and stay stored (the sign-out request then decides)', async () => {
    vi.useFakeTimers();
    store('m-left', 4, ['req-1']);
    fetchMock.mockRejectedValue(offline());
    const done = sendBeforeSignOut();
    await vi.advanceTimersByTimeAsync(SIGN_OUT_SEND_LIMIT_MS + 100);
    await done;
    expect(new Set(sent().map((s) => s.id))).toEqual(new Set(['req-1']));
    expect(stored('m-left')?.taps).toHaveLength(1);
  });

  it('SCO-013 AC5: the scoring screen on view sends its own taps: its match is not sent twice, and the sign-out waits while it still has some', async () => {
    vi.useFakeTimers();
    store('m-on-screen', 4, ['req-1']);
    let waiting = 1;
    const discard = vi.fn();
    const sendNow = vi.fn();
    registerScoringScreen({ matchId: 'm-on-screen', waiting: () => waiting, stuck: () => false, discard, sendNow });
    let finished = false;
    void sendBeforeSignOut().then(() => (finished = true));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(finished).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    // the screen is told to try at once, until the sign-out's limit
    expect(sendNow).toHaveBeenCalledWith(Date.now() - 1_000 + SIGN_OUT_SEND_LIMIT_MS);
    waiting = 0;
    await vi.advanceTimersByTimeAsync(200);
    expect(finished).toBe(true);
  });

  it('SCO-013 AC5: a screen whose rest is held by a refusal or a stop does not keep the sign-out waiting', async () => {
    registerScoringScreen({ matchId: 'm1', waiting: () => 2, stuck: () => true, discard: vi.fn(), sendNow: vi.fn() });
    await sendBeforeSignOut();
    expect(discardWaiting()).toBe(2);
  });
});

describe('SCO-013 items 5 and 6: discarding writes nothing on the server', () => {
  it('SCO-013 AC5, AC6: discarding tells the screen to stop, clears every stored match of this device and sends nothing', () => {
    store('m1', 3, ['a', 'b']);
    store('m2', 7, ['c']);
    localStorage.setItem(tapStoreKey('m3', 'another-device'), JSON.stringify({ version: 1, taps: [{ requestId: 'z', seq: 1, side: 'A' }] }));
    const discard = vi.fn();
    registerScoringScreen({ matchId: 'm1', waiting: () => 2, stuck: () => false, discard, sendNow: vi.fn() });
    // the screen's own taps are counted once, from the screen
    expect(discardWaiting()).toBe(3);
    expect(discard).toHaveBeenCalledTimes(1);
    expect(stored('m1')).toBeNull();
    expect(stored('m2')).toBeNull();
    expect(localStorage.getItem(tapStoreKey('m3', 'another-device'))).not.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('SCO-013 AC6: nothing waiting means nothing discarded and no warning', () => {
    expect(discardWaiting()).toBe(0);
    expect(peekDiscardedNotice()).toBe(false);
  });

  it('SCO-013 AC7: the warning for the PIN screen is read without clearing and shows once', async () => {
    const { noteDiscarded } = await import('../sign-out-outbox');
    noteDiscarded();
    expect(peekDiscardedNotice()).toBe(true);
    expect(peekDiscardedNotice()).toBe(true);
    clearDiscardedNotice();
    expect(peekDiscardedNotice()).toBe(false);
  });
});
