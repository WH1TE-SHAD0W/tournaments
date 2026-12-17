/**
 * The server's clock as the phone sees it (SCO-014 AC2). The referee list carries the server's time (`serverTime`); the
 * phone takes the offset from it, at the middle of the request, so a phone clock that is minutes off does not move the
 * timers. Only the offset is kept: no time is stored anywhere else. Until a list has arrived the offset is 0.
 */

let offsetMs = 0;

/** Sets the offset from one answer: the server's time against the middle of the request (sent to received). */
export function recordServerTime(serverTime: string, sentAt: number, receivedAt: number): void {
  const server = Date.parse(serverTime);
  if (Number.isNaN(server)) return;
  offsetMs = server - (sentAt + receivedAt) / 2;
}

/** The current server time in ms: the phone clock plus the offset. */
export function serverNow(): number {
  return Date.now() + offsetMs;
}

/** The offset in ms (tests and the timers read it; the screens use `serverNow`). */
export function serverClockOffset(): number {
  return offsetMs;
}

/** Forgets the offset (tests only, and the start of a fresh session). */
export function resetServerClock(): void {
  offsetMs = 0;
}

/** `mm:ss`, or `h:mm:ss` from one hour on. Negative or unknown values show as zero. */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60).toString().padStart(2, "0");
  const s = (total % 60).toString().padStart(2, "0");
  return h > 0 ? `${h}:${m}:${s}` : `${m}:${s}`;
}
