// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { restingNames, scheduleOf, type ScheduleFixture } from '../schedule-model';
import type { StandingsReply } from '../api';

// Synthetic Slovak names from docs/05-slovak.md; the ids are made up.
const members = [
  { playerId: 'p-1', name: 'Peter Novák' },
  { playerId: 'p-2', name: 'Jozef Horváth' },
  { playerId: 'p-3', name: 'Mária Kováčová' },
  { playerId: 'p-4', name: 'Martin Tóth' },
];

/** A fixture as the public standings read answers it; only the fields the model reads are meaningful. */
function fixture(id: string, round: number, a: string, b: string, stage: 'group' | 'playoff' = 'group'): ScheduleFixture {
  const player = (playerId: string) => ({ id: playerId, name: members.find((m) => m.playerId === playerId)?.name ?? '' });
  return { id, round, stage, status: 'scheduled', called: false, playerA: player(a), playerB: player(b), tableLabel: null } as unknown as ScheduleFixture;
}

describe('DIV-008 AC1: the resting players of a round', () => {
  it('DIV-008 AC1: a locked group that has lost a player and has 4 members names the two who have no fixture in a round', () => {
    const fixtures = [fixture('m-1', 1, 'p-1', 'p-2')];
    expect(restingNames(members, fixtures, 1)).toEqual(['Mária Kováčová', 'Martin Tóth']);
  });

  it('DIV-008 AC1: an even group with a full round names nobody', () => {
    const fixtures = [fixture('m-1', 1, 'p-1', 'p-2'), fixture('m-2', 1, 'p-3', 'p-4')];
    expect(restingNames(members, fixtures, 1)).toEqual([]);
  });
});

describe('DIV-008 AC1: the schedule keeps the group-stage matches only', () => {
  it('DIV-008 AC1: a playoff or decider fixture is not a fixture of the group schedule', () => {
    const reply = {
      divisions: [
        {
          id: 'div-a',
          name: 'Muži',
          stage: 'group_stage',
          groups: [{ id: 'g-1', name: 'Skupina 1', standings: [], fixtures: [fixture('m-1', 1, 'p-1', 'p-2'), fixture('m-9', 1, 'p-3', 'p-4', 'playoff')] }],
        },
      ],
    } as unknown as StandingsReply;
    const groups = scheduleOf(reply, 'div-a');
    expect(groups).toHaveLength(1);
    expect(groups[0]!.fixtures.map((f) => f.id)).toEqual(['m-1']);
    expect(scheduleOf(reply, 'div-missing')).toEqual([]);
  });
});
