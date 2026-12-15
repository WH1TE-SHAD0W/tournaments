import { describe, expect, it } from 'vitest';
import { masterMatchOrder, GroupFixtures } from './masterOrder';
import { bergerRounds } from './fixtures';

describe('Master match order (RUL-012 AC1)', () => {
  it('RUL-012 AC1: builds master order as round 1 of every group, then round 2, etc., in Berger order', () => {
    const roundsG1 = bergerRounds(4); // 3 rounds
    const roundsG2 = bergerRounds(3); // 3 rounds (odd group)

    const fixtures: readonly GroupFixtures[] = [
      { divisionId: 'div-A', groupId: 'group-1', rounds: roundsG1 },
      { divisionId: 'div-A', groupId: 'group-2', rounds: roundsG2 },
    ];

    const master = masterMatchOrder(fixtures);

    // Each round should contain matches from both groups for that round index before moving to round index 1
    // Round 0 matches from group-1 and group-2
    const round0 = master.filter((m) => m.roundIndex === 0);
    expect(round0.some((m) => m.groupId === 'group-1')).toBe(true);
    expect(round0.some((m) => m.groupId === 'group-2')).toBe(true);

    // Verify round grouping order: all round 0 before any round 1
    let seenRound1 = false;
    for (const m of master) {
      if (m.roundIndex === 1) seenRound1 = true;
      if (seenRound1 && m.roundIndex === 0) {
        expect.fail('Found round 0 match after round 1 match');
      }
    }
  });
});
