import { playerOnLeft } from '@tournaments/rules';

/**
 * SCO-015 AC5, AC6: the two players in screen order (left, right) for a set, from who stood on the referee's left at
 * the start and the 1-based set number, through packages/rules. A missing side (a match started before sides were
 * saved, or a read from an older server) keeps player A on the left in every set (AC7): its sides are not known.
 */
export function panelOrder(startLeft: 'A' | 'B' | null | undefined, setNumber: number): ['A' | 'B', 'A' | 'B'] {
  if (startLeft !== 'A' && startLeft !== 'B') return ['A', 'B'];
  const index = Number.isInteger(setNumber) && setNumber >= 1 ? setNumber - 1 : 0;
  const left = playerOnLeft(startLeft === 'B' ? 2 : 1, index) === 1 ? 'A' : 'B';
  return left === 'A' ? ['A', 'B'] : ['B', 'A'];
}
