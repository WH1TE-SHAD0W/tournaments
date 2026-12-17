import { describe, expect, it } from 'vitest';
import { groupTable, FinishedMatch } from './groupTable';

describe('Group table computation (RUL-008)', () => {
  it('RUL-008 AC1: computes played, won, lost, points, sets and points difference correctly', () => {
    const players = ['p1', 'p2', 'p3'];
    const matches: readonly FinishedMatch[] = [
      {
        player1Id: 'p1',
        player2Id: 'p2',
        winnerId: 'p1',
        sets: [
          { player1Points: 11, player2Points: 5 },
          { player1Points: 11, player2Points: 7 },
        ],
      },
      {
        player1Id: 'p1',
        player2Id: 'p3',
        winnerId: 'p1',
        sets: [
          { player1Points: 11, player2Points: 9 },
          { player1Points: 11, player2Points: 8 },
        ],
      },
    ];

    const table = groupTable(players, matches);
    expect(table).toHaveLength(3);
    // p1: 2 matches played, 2 won, 0 lost, 4 pts
    expect(table[0].playerId).toBe('p1');
    expect(table[0].played).toBe(2);
    expect(table[0].won).toBe(2);
    expect(table[0].points).toBe(4);
    expect(table[0].setsDiff).toBe(4);
  });

  it('RUL-014 AC3: a flagged walkover counts the sets needed to win and no points in the table', () => {
    const matches: readonly FinishedMatch[] = [
      {
        player1Id: 'p1',
        player2Id: 'p2',
        winnerId: 'p1',
        isWalkover: true,
        sets: [0, 1, 2].map(() => ({ player1Points: 0, player2Points: 0 })), // best of 5: 3-0, no points
      },
    ];
    const [first, second] = groupTable(['p1', 'p2'], matches);
    expect(first).toMatchObject({ playerId: 'p1', won: 1, setsFor: 3, setsAgainst: 0, setsDiff: 3, pointsDiff: 0 });
    expect(second).toMatchObject({ playerId: 'p2', lost: 1, points: 0, setsFor: 0, setsAgainst: 3, setsDiff: -3, pointsDiff: 0 });
  });

  it('RUL-014 AC1: a walkover recorded as 11-0 per set counts those points', () => {
    const matches: readonly FinishedMatch[] = [
      { player1Id: 'p1', player2Id: 'p2', winnerId: 'p2', isWalkover: true, sets: [0, 1].map(() => ({ player1Points: 0, player2Points: 11 })) },
    ];
    const rows = groupTable(['p1', 'p2'], matches);
    expect(rows[0]).toMatchObject({ playerId: 'p2', setsDiff: 2, pointsDiff: 22 });
  });

  it('RUL-008 AC1: a match without a winner is not a finished match and does not count as played', () => {
    const matches: readonly FinishedMatch[] = [
      { player1Id: 'p1', player2Id: 'p2', sets: [{ player1Points: 11, player2Points: 3 }] },
    ];
    const rows = groupTable(['p1', 'p2'], matches);
    expect(rows.every((r) => r.played === 0 && r.setsFor === 0 && r.pointsFor === 0)).toBe(true);
  });
});
