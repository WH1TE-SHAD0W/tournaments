import { describe, expect, it } from 'vitest';
import { overviewPairs, overviewState } from '../playoffs-model';
import type { BracketPreviewView } from '../playoffs-api';

const preview = (status: BracketPreviewView['status'], blocker: BracketPreviewView['blocker'] = null) => ({ status, blocker });

describe('the bracket section cards (#1118)', () => {
  it('BRK-001 AC1: a division whose group matches are not all played waits on its groups', () => {
    expect(overviewState('group_stage', preview('provisional', 'group_stage_incomplete'), 0)).toBe('waiting');
    expect(overviewState('group_stage', preview('no_groups', 'group_stage_incomplete'), 0)).toBe('waiting');
    // Before the groups play, the division is not in its group stage at all.
    for (const stage of ['pool', 'started']) expect(overviewState(stage, undefined, 0)).toBe('waiting');
    // The preview not read yet: the card does not guess "ready".
    expect(overviewState('group_stage', undefined, 0)).toBe('waiting');
  });

  it('BRK-001 AC1: with the group stage complete the card is ready, also while a tie or a seed draw is still open', () => {
    expect(overviewState('group_stage', preview('settled'), 0)).toBe('ready');
    expect(overviewState('group_stage', preview('ties_to_settle', 'not_settled'), 0)).toBe('ready');
    expect(overviewState('group_stage', preview('seed_draw_pending', 'not_settled'), 0)).toBe('ready');
  });

  it('BRK-004 AC1: a confirmed bracket is generated: its matches exist, or the division plays its play-offs or is complete', () => {
    expect(overviewState('group_stage', preview('confirmed', 'confirmed'), 0)).toBe('generated');
    expect(overviewState('playoffs', undefined, 0)).toBe('generated');
    expect(overviewState('completed', undefined, 0)).toBe('generated');
    expect(overviewState('group_stage', undefined, 2)).toBe('generated');
  });

  it('BRK-004 AC1, REG-008 item 6: the card shows the first round\'s pairings in drawing order, with nicknames, an unknown slot as such', () => {
    const rounds = [
      { round: 2, matches: [{ id: 'f', playerA: null, playerB: null }] },
      {
        round: 1,
        matches: [
          { id: 'a', playerA: { name: 'Mária Kováčová', nickname: 'Majka' }, playerB: { name: 'Lucia Szabová' } },
          { id: 'b', playerA: { name: 'Peter Novák' }, playerB: null },
        ],
      },
    ];
    expect(overviewPairs(rounds)).toEqual([
      { id: 'a', number: 1, playerA: { name: 'Mária Kováčová', nickname: 'Majka' }, playerB: { name: 'Lucia Szabová' } },
      { id: 'b', number: 2, playerA: { name: 'Peter Novák' }, playerB: null },
    ]);
    expect(overviewPairs([])).toEqual([]);
  });
});

describe('the bracket section cards when the qualifiers cannot make a bracket (#1118)', () => {
  it('BRK-001 AC1: a complete group stage whose qualifiers are too few or not valid is blocked, never "ready"', () => {
    expect(overviewState('group_stage', preview('settled', 'too_few_qualifiers'), 0)).toBe('blocked');
    expect(overviewState('group_stage', preview('settled', 'invalid_qualifiers'), 0)).toBe('blocked');
  });
});
