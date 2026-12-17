import { currentServer, type BestOf } from '@tournaments/rules';

/**
 * Who serves now (SCO-005 AC2, RUL-002). The phone does not decide the serve: it asks `currentServer` from
 * `packages/rules` with the stored first server, the set index and the shown score. Because the score is the shown one,
 * the serve follows every tap and an undo (RUL-002 AC4) without anything else stored.
 * Returns the index of the side that serves (0 = A, 1 = B).
 */
export function servingIndex(input: {
  firstServer: 'A' | 'B';
  setIndex: number;
  points: readonly [number, number];
  bestOf: BestOf;
}): 0 | 1 {
  const server = currentServer({
    bestOf: input.bestOf,
    sets: [],
    player1CurrentPoints: input.points[0],
    player2CurrentPoints: input.points[1],
    firstServer: input.firstServer === 'B' ? 2 : 1,
    setIndex: input.setIndex,
  });
  return server === 1 ? 0 : 1;
}
