/**
 * The server's clock as the player page sees it (SPN-010 item 8): a serving's age is counted on the server's clock, so a
 * phone whose clock is off neither shows a thank-you for an old serving nor hides one for a new serving. The page's
 * answer carries no server time in its body, so the offset comes from the answer's HTTP `Date` header (whole seconds;
 * half a second is added for the cut-off part) against the middle of the request, as on the TV (`tv-clock.ts`). Only
 * the offset is kept. Until an answer with a `Date` header has arrived, the phone's clock is used.
 */

let offsetMs = 0;

/** Sets the offset from one answer's `Date` header, read between `sentAt` and `receivedAt` on the phone's clock. */
export function recordPlayerServerDate(date: string | null | undefined, sentAt: number, receivedAt: number): void {
  if (!date) return;
  const server = Date.parse(date);
  if (Number.isNaN(server)) return;
  offsetMs = server + 500 - (sentAt + receivedAt) / 2;
}

/** The current server time in ms: the phone's clock plus the offset. */
export function playerServerNow(): number {
  return Date.now() + offsetMs;
}

/** Forgets the offset (tests only). */
export function resetPlayerClock(): void {
  offsetMs = 0;
}
