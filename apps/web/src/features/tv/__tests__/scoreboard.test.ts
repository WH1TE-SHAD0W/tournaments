import { describe, expect, it } from 'vitest';
import { tvSetColumns } from '../scoreboard';

// DSH-007 item 2 (#1308): the column model of the TV card's tennis-style scoreboard.

const game = (index: number, pointsA: number, pointsB: number) => ({
  index,
  pointsA,
  pointsB,
  startedAt: null,
  endedAt: '2026-12-29T10:00:00.000Z',
});

describe('DSH-007 AC2 (#1308 AC1, AC2): tvSetColumns, one column per finished set plus the set in play', () => {
  it('DSH-007 AC2 (#1308 AC1): the finished sets in order, then the set in play last', () => {
    const columns = tvSetColumns({ games: [game(2, 0, 11), game(1, 11, 0)], sets: [1, 1], points: [7, 11], setIndex: 2, finished: false });
    expect(columns).toEqual([
      { index: 1, points: [11, 0], winner: 'A', inPlay: false },
      { index: 2, points: [0, 11], winner: 'B', inPlay: false },
      { index: 3, points: [7, 11], winner: null, inPlay: true },
    ]);
  });

  it('DSH-007 AC2 (#1308 AC2): before the first set ends there is only the set in play', () => {
    expect(tvSetColumns({ games: [], sets: [0, 0], points: [0, 0], setIndex: 0, finished: false })).toEqual([
      { index: 1, points: [0, 0], winner: null, inPlay: true },
    ]);
  });

  it('DSH-007 AC2 (#1308 AC2): a read without games (an older server) leaves the finished sets without points', () => {
    expect(tvSetColumns({ games: undefined, sets: [1, 0], points: [4, 2], setIndex: 1, finished: false })).toEqual([
      { index: 1, points: [null, null], winner: null, inPlay: false },
      { index: 2, points: [4, 2], winner: null, inPlay: true },
    ]);
  });

  it('DSH-007 AC2 (#1308 AC3): the winner of each finished set is named for the accent', () => {
    const columns = tvSetColumns({ games: [game(1, 9, 11), game(2, 12, 10)], sets: [1, 1], points: [0, 0], setIndex: 2, finished: false });
    expect(columns.map((c) => c.winner)).toEqual(['B', 'A', null]);
  });
});

describe('DSH-007 AC2 (#1308 AC4): tvSetColumns once the match is over', () => {
  it('DSH-007 AC2 (#1308 AC4): a best of 5 ending 3–0 has three columns and none in play; the last set is the live score’s', () => {
    const columns = tvSetColumns({ games: [game(1, 11, 4), game(2, 11, 6)], sets: [3, 0], points: [11, 3], setIndex: 2, finished: true });
    expect(columns).toEqual([
      { index: 1, points: [11, 4], winner: 'A', inPlay: false },
      { index: 2, points: [11, 6], winner: 'A', inPlay: false },
      { index: 3, points: [11, 3], winner: 'A', inPlay: false },
    ]);
  });

  it('DSH-007 AC2 (#1308 AC4): a read that already holds the last set keeps its points', () => {
    const columns = tvSetColumns({ games: [game(1, 11, 4), game(2, 5, 11), game(3, 11, 9)], sets: [2, 1], points: [0, 0], setIndex: 2, finished: true });
    expect(columns.map((c) => [c.points, c.winner, c.inPlay])).toEqual([
      [[11, 4], 'A', false],
      [[5, 11], 'B', false],
      [[11, 9], 'A', false],
    ]);
  });

  it('DSH-007 AC2 (#1308 AC4): the columns stop at the sets played, whatever set index the score carries', () => {
    const columns = tvSetColumns({ games: [game(1, 11, 2), game(2, 11, 3)], sets: [2, 0], points: [0, 0], setIndex: 5, finished: true });
    expect(columns.map((c) => c.index)).toEqual([1, 2]);
    expect(columns.some((c) => c.inPlay)).toBe(false);
  });
});
