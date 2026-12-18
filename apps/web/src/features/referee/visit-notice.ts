/**
 * A one-visit notice from the scoring screen to the match list (SCO-010 item 2): a retirement that was recorded, or a
 * refusal that closed the match. The screen leaves for the list at once, so the notice waits here for the next mount of
 * the list only, is shown once and is not kept across a reload (the same rule as the stored result, finish-notice.ts).
 */
export type VisitNotice = { text: string; tone: "status" | "alert" };

let notice: VisitNotice | null = null;

/** Called by the scoring screen before it leaves for the list. */
export function rememberVisitNotice(text: string, tone: VisitNotice["tone"]): void {
  notice = { text, tone };
}

/** The notice that waits for the list, or null. Does not clear it: the list clears it once it has shown the notice. */
export function peekVisitNotice(): VisitNotice | null {
  return notice;
}

/** The list has shown the notice: it is not shown again on the next visit. */
export function clearVisitNotice(): void {
  notice = null;
}
