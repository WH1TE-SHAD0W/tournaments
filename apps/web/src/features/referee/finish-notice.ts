/**
 * The notice that a match's result is stored, from the scoring screen to the match list (SCO-007 AC3). The screen
 * leaves for the list right after the finish, so the notice waits here for the next mount of the list only. A reload
 * drops it: the finished match is not on the list any more, which is what a reload must show.
 */
let storedResult = false;

/** Called by the scoring screen when the server has stored the match as completed. */
export function rememberStoredResult(): void {
  storedResult = true;
}

/** True when a stored result waits for the list. Does not clear it: the list clears it once it has shown the notice. */
export function peekStoredResult(): boolean {
  return storedResult;
}

/** The list has shown the notice: it is not shown again on the next visit (announced once). */
export function clearStoredResult(): void {
  storedResult = false;
}
