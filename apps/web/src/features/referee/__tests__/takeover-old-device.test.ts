import { describe, it, expect } from 'vitest';
import { canTap, initialTapState, reduceTap, type TapState } from '../tap-queue';

// SCO-004 AC4: after a takeover, the old device's next tap is refused with MATCH_LOCKED and the state; the screen stops
// the panels and says that another phone took the match over. Pure reducer: no I/O.
const NOW = 1_000_000;
const base = (over: Partial<TapState> = {}): TapState => ({
  ...initialTapState,
  confirmed: { version: 4, lastTapSeq: 10, points: [3, 2], sets: [0, 0], currentSet: 1, bestOf: 3, matchWon: false },
  ...over,
});

describe('SCO-004 AC4: the old device is refused after a takeover', () => {
  it('SCO-004 AC4: a tap refused with MATCH_LOCKED stops the panels with the locked notice and the waiting taps do not count', () => {
    let s = base();
    s = reduceTap(s, { type: 'tap', side: 'A', requestId: 'old-1' });
    s = reduceTap(s, { type: 'tap', side: 'B', requestId: 'old-2' });
    s = reduceTap(s, { type: 'sent' });
    const refused = reduceTap(s, { type: 'refused', code: 'MATCH_LOCKED', server: null, at: NOW });
    expect(refused.stop).toBe('locked');
    expect(refused.queue).toEqual([]);
    expect(refused.notice).toMatchObject({ kind: 'locked' });
    expect(canTap(refused)).toBe(false);
  });
});
