/**
 * The server's clock as the TV sees it (SCO-009 item 1, SCO-014 item 2): a timeout's end comes from the server, so the
 * countdown must tick in server time too, or a TV whose clock is off would show the wrong time left. The public tables
 * read carries no server time in its body, so the offset is taken from the answer's HTTP `Date` header (whole
 * seconds; half a second is added for the cut-off part) against the middle of the request. Only the offset is kept.
 * Until an answer with a `Date` header has arrived the offset is 0.
 */

let offsetMs = 0;

/** Sets the offset from one answer's `Date` header, read between `sentAt` and `receivedAt` on the TV's clock. */
export function recordServerDate(date: string | null | undefined, sentAt: number, receivedAt: number): void {
  if (!date) return;
  const server = Date.parse(date);
  if (Number.isNaN(server)) return;
  offsetMs = server + 500 - (sentAt + receivedAt) / 2;
}

/** The offset in ms to add to the TV's clock to get the server's. */
export function tvClockOffset(): number {
  return offsetMs;
}

/** Forgets the offset (tests only). */
export function resetTvClock(): void {
  offsetMs = 0;
}

/**
 * The seconds left of a running timeout (SCO-009 item 1, DSH-007 item 2), or null when none runs at `now`. The end
 * time is the server's (`timeoutEndsAt`, from the read or the live score); `now` is the TV's server-corrected clock.
 * Rounded up, so it starts at 01:00 and never shows 00:00 while still running.
 */
export function timeoutLeftMs(endsAt: string | null, now: number | undefined): number | null {
  if (!endsAt || now === undefined) return null;
  const end = Date.parse(endsAt);
  if (Number.isNaN(end) || end <= now) return null;
  return Math.ceil((end - now) / 1000) * 1000;
}
