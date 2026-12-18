/** One player's marks on a public table: the cards given (SCO-016 item 7) and whether their timeout is used (SCO-009 item 6). */
export interface PlayerMarksView {
  yellow: boolean;
  red: boolean;
  timeoutUsed: boolean;
}

/** One side's marks from the public table read; a read without the fields (an older server) shows none. */
export function marksOf(
  current: { cards?: Record<'A' | 'B', { yellow: boolean; red: boolean }>; timeoutUsed?: Record<'A' | 'B', boolean> },
  side: 'A' | 'B',
): PlayerMarksView {
  return {
    yellow: current.cards?.[side].yellow ?? false,
    red: current.cards?.[side].red ?? false,
    timeoutUsed: current.timeoutUsed?.[side] ?? false,
  };
}
