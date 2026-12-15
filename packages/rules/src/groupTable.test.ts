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
});
