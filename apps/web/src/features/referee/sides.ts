import { playerOnLeft, type DecidingSetScore } from '@tournaments/rules';

/**
 * SCO-015 AC5, AC6: the two players in screen order (left, right) for a set, from who stood on the referee's left at
 * the start, the 1-based set number and, for the deciding set's change of ends at 5 points, the format and the shown
 * points, through packages/rules. A missing side (a match started before sides were saved, or a read from an older
 * server) keeps player A on the left in every set (AC7): its sides are not known.
 */
export function panelOrder(
  startLeft: 'A' | 'B' | null | undefined,
  setNumber: number,
  score?: { bestOf: number | null | undefined; points: readonly [number, number] | readonly number[] },
): ['A' | 'B', 'A' | 'B'] {
  if (startLeft !== 'A' && startLeft !== 'B') return ['A', 'B'];
  const index = Number.isInteger(setNumber) && setNumber >= 1 ? setNumber - 1 : 0;
  const bestOf = score?.bestOf;
  const deciding: DecidingSetScore | undefined =
    score && (bestOf === 3 || bestOf === 5 || bestOf === 7)
      ? { bestOf, points: [score.points[0] ?? 0, score.points[1] ?? 0] as const }
      : undefined;
  const left = playerOnLeft(startLeft === 'B' ? 2 : 1, index, deciding) === 1 ? 'A' : 'B';
  return left === 'A' ? ['A', 'B'] : ['B', 'A'];
}
