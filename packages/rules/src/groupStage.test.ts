import { describe, expect, it } from 'vitest';
import { GROUP_MATCH_END_STATES, groupStageState, isGroupMatchFinished } from './groupStage.js';

describe('BRK-001 AC1: a division\'s group stage is complete when every group match is finished', () => {
  it.each(GROUP_MATCH_END_STATES)('BRK-001 AC1: a match ended as %s counts as finished', (status) => {
    expect(isGroupMatchFinished(status)).toBe(true);
    expect(groupStageState([{ status: 'completed' }, { status }])).toEqual({ complete: true, totalMatches: 2, unfinishedMatches: 0 });
  });

  it('BRK-001 AC1: every end state together completes the stage', () => {
    expect(groupStageState(GROUP_MATCH_END_STATES.map((status) => ({ status })))).toEqual({
      complete: true, totalMatches: 4, unfinishedMatches: 0,
    });
  });

  it.each(['scheduled', 'called', 'in_play'])('BRK-001 AC1: one match still %s keeps the stage open', (status) => {
    expect(isGroupMatchFinished(status)).toBe(false);
    expect(groupStageState([{ status: 'completed' }, { status: 'walkover' }, { status }])).toEqual({
      complete: false, totalMatches: 3, unfinishedMatches: 1,
    });
  });

  it('BRK-001 AC1: an unknown status is not an end state', () => {
    expect(groupStageState([{ status: 'paused' }]).complete).toBe(false);
  });

  it('BRK-001 AC1: with no group match the stage is not complete', () => {
    expect(groupStageState([])).toEqual({ complete: false, totalMatches: 0, unfinishedMatches: 0 });
  });
});
