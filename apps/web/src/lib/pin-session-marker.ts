import { useSyncExternalStore } from 'react';

/**
 * DSH-012 item 8 (#1226) and DSH-015 item 6 (#1400): a note in this browser that a referee or buffet PIN session of a
 * tournament was opened here, so the headers can leave out the register button and offer the sign-out without asking
 * the server (a session check of a visitor without a session would answer 401 on every public page). The note holds the
 * role only: never the PIN, the typed name or the cookie. The PIN cookies are the browser's, not the tournament's, and
 * a sign-in replaces the other role's session (BUF-011), so a browser keeps one note: a sign-in removes the notes of
 * every other tournament. A successful sign-out removes it; a session that ended on the server may leave it behind, and
 * then the header still offers the sign-out, which clears it.
 */
const PREFIX = 'rally_pin_session:';

export type PinRole = 'referee' | 'buffet';

const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function markPinSession(tournamentId: string, role: PinRole): void {
  try {
    const store = storage();
    if (store) {
      const own = `${PREFIX}${tournamentId}`;
      const keys = Array.from({ length: store.length }, (_, i) => store.key(i));
      for (const key of keys) if (key?.startsWith(PREFIX) && key !== own) store.removeItem(key);
      store.setItem(own, role);
    }
  } catch {
    // Site data blocked: the header then shows the register button, which is harmless.
  }
  changed();
}

/** Drops the note of the session that ended; a note of the other role is a newer sign-in in another tab and stays. */
export function clearPinSession(tournamentId: string, role: PinRole): void {
  try {
    if (pinSessionRole(tournamentId) === role) storage()?.removeItem(`${PREFIX}${tournamentId}`);
  } catch {
    // Nothing to clear.
  }
  changed();
}

/** The role of the PIN session noted for this tournament, or null. */
export function pinSessionRole(tournamentId: string): PinRole | null {
  try {
    const role = storage()?.getItem(`${PREFIX}${tournamentId}`);
    return role === 'referee' || role === 'buffet' ? role : null;
  } catch {
    return null;
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Another tab's sign-in or sign-out.
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

/** `pinSessionRole` that follows a sign-in and a sign-out while the page is open (DSH-015 item 4). */
export function usePinSessionRole(tournamentId: string): PinRole | null {
  return useSyncExternalStore(subscribe, () => pinSessionRole(tournamentId), () => null);
}
