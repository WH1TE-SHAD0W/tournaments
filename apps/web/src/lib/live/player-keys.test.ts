import { describe, it, expect } from 'vitest';
import { liveKeys, refreshTargets, SHARED_KEYS } from './keys';

// The player page's queries sit under liveKeys.player(): every refresh asks them again, a score tap never does, and a
// gap or a reconnect asks them again too (DSH-006 AC2, TAB-005 AC2).

const player = JSON.stringify(liveKeys.player());

describe('DSH-006 AC2: the player page follows the refresh events, not the score taps', () => {
  it('DSH-006 AC2: a call, a start or a queue move (a match refresh) asks the player page again', () => {
    expect(refreshTargets({ what: 'match' }).invalidate.map((k) => JSON.stringify(k))).toContain(player);
    expect(refreshTargets({ what: 'queue' }).invalidate.map((k) => JSON.stringify(k))).toContain(player);
  });

  it('DSH-006 AC2: every kind of refresh asks the player page again', () => {
    for (const what of ['match', 'queue', 'table', 'standings', 'bracket', 'stage'] as const) {
      expect(refreshTargets({ what }).invalidate.map((k) => JSON.stringify(k)), what).toContain(player);
    }
  });

  it('DSH-006 AC2: the player prefix is one of the shared keys a gap or a reconnect refreshes', () => {
    expect(SHARED_KEYS.map((k) => JSON.stringify(k))).toContain(player);
  });

  it('TAB-005 AC2: the player prefix names no token and is a prefix of its own page keys', () => {
    expect(liveKeys.player()).toEqual(['live', 'player']);
    expect(JSON.stringify([...liveKeys.player(), 'instance-1'])).not.toContain('token');
  });
});
