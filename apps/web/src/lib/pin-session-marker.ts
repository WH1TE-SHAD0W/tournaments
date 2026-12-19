/**
 * DSH-012 item 8 (#1226): a note in this browser that a referee or buffet PIN session of a tournament was opened here, so
 * the public header can leave out the register button without asking the server (a session check of a visitor without a
 * session would answer 401 on every public page). The note holds the role only: never the PIN, the typed name or the
 * cookie. One note per tournament, as signing in to the other PIN role replaces the session (BUF-011). It is set by a
 * successful sign-in and removed by the buffet's sign-out; a session that ended on the server may leave it behind, and
 * then the header only hides the button (settled by default, 2026-12-19).
 */
const PREFIX = 'rally_pin_session:';

export type PinRole = 'referee' | 'buffet';

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function markPinSession(tournamentId: string, role: PinRole): void {
  try {
    storage()?.setItem(`${PREFIX}${tournamentId}`, role);
  } catch {
    // Site data blocked: the header then shows the register button, which is harmless.
  }
}

export function clearPinSession(tournamentId: string): void {
  try {
    storage()?.removeItem(`${PREFIX}${tournamentId}`);
  } catch {
    // Nothing to clear.
  }
}

export function hasPinSession(tournamentId: string): boolean {
  try {
    const role = storage()?.getItem(`${PREFIX}${tournamentId}`);
    return role === 'referee' || role === 'buffet';
  } catch {
    return false;
  }
}
