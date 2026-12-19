/**
 * The stage line of a match (DSH-007 item 2, #1102): which part of the event a match belongs to, as codes only; the
 * screen turns them into Slovak text. Pure: no I/O, no clock.
 */

/** A playoff round named from the bracket size, counted back from the final; round 0 is the play-in. */
export type PlayoffRoundCode =
  'playIn' | 'round' | 'eighth' | 'quarter' | 'semi' | 'final' | 'thirdPlace';

/**
 * The code of a playoff round (DSH-007 item 2): a round of 2 is the final, of 4 the semifinal, of 8 the quarterfinal,
 * of 16 the eighth-final; the third-place match is its own code; an earlier round of a bigger bracket is `round`
 * (shown with its number, counted from the first round, DSH-007 Default); round 0 is the play-in.
 */
export function playoffRoundCode(
  round: number,
  lastRound: number,
  thirdPlace: boolean,
): PlayoffRoundCode {
  if (thirdPlace) return 'thirdPlace';
  if (round === 0) return 'playIn';
  const fromEnd = lastRound - round;
  if (fromEnd <= 0) return 'final';
  if (fromEnd === 1) return 'semi';
  if (fromEnd === 2) return 'quarter';
  if (fromEnd === 3) return 'eighth';
  return 'round';
}
