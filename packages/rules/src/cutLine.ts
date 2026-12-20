/**
 * The qualifying cut line in a group table (BRK-002 item 2, DSH-004 items 2 and 4, ADM-019 item 6). The server says
 * who qualifies and who is tied for the last spot; this function says only after which row the line is drawn, so the
 * public Groups tab and any other screen that draws it agree.
 */

/** The ids of the qualifiers, or of the players tied for the last spot, as a set or a list. */
export type RowIdSelection = ReadonlySet<string> | readonly string[];

function has(selection: RowIdSelection, id: string): boolean {
  return selection instanceof Set ? selection.has(id) : (selection as readonly string[]).includes(id);
}

/**
 * The index of the row the cut line is drawn under, or -1 when no line is drawn (nobody qualifies, or nobody is left
 * below the line). The line follows the last qualifying or tied row, never a fixed place: a skipped club player
 * (ADM-018) ranked among the qualifying places sits above the line without being marked as going through, and a club
 * player ranked below them moves the line up (ADM-019 item 6, RUL-009 item 4).
 */
export function cutLineAfter(rowIds: readonly string[], qualified: RowIdSelection, tied: RowIdSelection = []): number {
  let last = -1;
  rowIds.forEach((id, index) => {
    if (has(qualified, id) || has(tied, id)) last = index;
  });
  return last >= 0 && last < rowIds.length - 1 ? last : -1;
}
