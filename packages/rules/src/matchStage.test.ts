import { describe, expect, it } from 'vitest';
import { playoffRoundCode } from './matchStage.js';

describe('DSH-007 item 2: the playoff round code', () => {
  it('DSH-007 item 2: a round is named from the bracket size, counted back from the final', () => {
    // A bracket of 16: rounds 1..4.
    expect([1, 2, 3, 4].map((r) => playoffRoundCode(r, 4, false))).toEqual([
      'eighth',
      'quarter',
      'semi',
      'final',
    ]);
    // A bracket of 4: rounds 1..2.
    expect([1, 2].map((r) => playoffRoundCode(r, 2, false))).toEqual(['semi', 'final']);
    // A bracket of 2: one round, the final.
    expect(playoffRoundCode(1, 1, false)).toBe('final');
  });

  it('DSH-007 item 2: the third-place match is "O 3. miesto" whatever its round', () => {
    expect(playoffRoundCode(3, 3, true)).toBe('thirdPlace');
  });

  it('DSH-007 Default: a round of more than 16 is `round`; round 0 is the play-in (settled by default, 2026-12-18)', () => {
    expect([1, 2, 3, 4, 5].map((r) => playoffRoundCode(r, 5, false))).toEqual([
      'round',
      'eighth',
      'quarter',
      'semi',
      'final',
    ]);
    expect(playoffRoundCode(0, 3, false)).toBe('playIn');
  });
});
