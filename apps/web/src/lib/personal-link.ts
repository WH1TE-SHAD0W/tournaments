import { useCallback, useEffect, useState } from 'react';
import { pageTournamentId, tournamentIdOfPath } from './tournament-path';

export const PERSONAL_LINK_STORAGE_KEY = 'rally_player_link';
export const LEGACY_PLAYER_TOKEN_KEY = 'rally_player_token';
const PERSONAL_LINK_CHANGED_EVENT = 'rally:personal-link-changed';

/**
 * Where the link of the page's tournament is kept (#1030): one entry per tournament, so a player of two tournaments
 * keeps both links. Outside a tournament's site (and for links stored before #1030) it is the one shared entry.
 */
function storageKey(tournamentId: string | null = pageTournamentId()): string {
  return tournamentId ? `${PERSONAL_LINK_STORAGE_KEY}:${tournamentId}` : PERSONAL_LINK_STORAGE_KEY;
}

/** The player page's path: `/t/<id>/player` inside a tournament's site (#1030), `/player` outside one. */
function isPlayerPath(pathname: string): boolean {
  if (pathname === '/player') return true;
  const id = tournamentIdOfPath(pathname);
  return id !== null && pathname === `/t/${encodeURIComponent(id)}/player`;
}

/** The tournament a stored or pasted link names, or null for a bare token or a `/player` link of before #1030. */
function linkTournament(link: string | null): string | null {
  if (!link) return null;
  try {
    return tournamentIdOfPath(new URL(link.trim(), 'http://localhost').pathname);
  } catch {
    return null;
  }
}

/**
 * Extracts a raw player token from either a personal link (`/player?token=...` or full URL)
 * or a bare token string. Rejects invalid paths or malformed values.
 */
export function extractTokenFromPersonalLink(
  linkOrToken: string | null | undefined,
): string | null {
  if (typeof linkOrToken !== 'string') return null;
  const trimmed = linkOrToken.trim();
  if (!trimmed) return null;

  if (
    trimmed.startsWith('/player') ||
    trimmed.startsWith('/t/') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('?')
  ) {
    try {
      const urlInput = trimmed.startsWith('?') ? `/player${trimmed}` : trimmed;
      const parsed = new URL(urlInput, 'http://localhost');
      if (!isPlayerPath(parsed.pathname)) {
        return null;
      }
      const token = parsed.searchParams.get('token')?.trim() ?? '';
      return token && !/\s/.test(token) ? token : null;
    } catch {
      return null;
    }
  }

  if (/[/\\?:]|\s/.test(trimmed)) {
    return null;
  }

  return trimmed;
}

/**
 * Builds the canonical relative personal link: `/t/<id>/player?token=<token>` for the page's tournament (REG-003,
 * #1030), or `/player?token=<token>` outside a tournament's site.
 */
export function buildPersonalLink(token: string, tournamentId: string | null = pageTournamentId()): string {
  const trimmed = token.trim();
  if (!trimmed) return '';
  const path = tournamentId ? `/t/${encodeURIComponent(tournamentId)}/player` : '/player';
  return `${path}?token=${encodeURIComponent(trimmed)}`;
}

/**
 * The browser's storage, or `null` when it is missing or blocked. Even `typeof localStorage` throws
 * when the visitor blocks site data, so every access goes through this one guarded read.
 */
function getStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

// The token of the registration that has just happened, handed from the form to the confirmation
// page in memory (never in the address, never needing storage). Gone after a reload, by design.
let handedOverToken: string | null = null;

/** Keeps the new player's token in memory for the confirmation page. */
export function handOverPersonalToken(linkOrToken: string): void {
  handedOverToken = extractTokenFromPersonalLink(linkOrToken);
}

/** The token handed over by the form, if any (stays available until the next registration). */
export function getHandedOverPersonalToken(): string | null {
  return handedOverToken;
}

function notifyPersonalLinkChanged(): void {
  if (typeof globalThis.window === 'undefined' || typeof globalThis.CustomEvent === 'undefined') {
    return;
  }
  try {
    globalThis.window.dispatchEvent(new globalThis.CustomEvent(PERSONAL_LINK_CHANGED_EVENT));
  } catch {
    // Ignore event dispatch errors in restricted environments
  }
}

/**
 * Stores the player's personal link (`/t/<id>/player?token=<token>`) in `localStorage`, in the page tournament's entry.
 * Returns the link, or `null` if the input does not contain a valid token. Never throws; use
 * `isPersonalLinkStored` to learn whether the browser really kept it.
 */
export function storePersonalLink(linkOrToken: string): string | null {
  const token = extractTokenFromPersonalLink(linkOrToken);
  if (!token) return null;

  const link = buildPersonalLink(token);
  const storage = getStorage();
  if (storage) {
    try {
      storage.setItem(storageKey(), link);
      notifyPersonalLinkChanged();
    } catch {
      // Ignore storage errors (e.g. private browsing / quota exceeded)
    }
  }
  return link;
}

/** True when the browser holds exactly this token as the stored personal link (a refused write is false). */
export function isPersonalLinkStored(linkOrToken: string): boolean {
  const token = extractTokenFromPersonalLink(linkOrToken);
  return token !== null && getStoredPersonalToken() === token;
}

/**
 * Reads the page tournament's stored personal link (`/t/<id>/player?token=<token>`) from `localStorage`.
 * Falls back to the legacy `rally_player_token` key if present.
 */
export function getStoredPersonalLink(): string | null {
  try {
    const storage = getStorage();
    if (!storage) return null;
    const tournamentId = pageTournamentId();
    const scopedLink = storage.getItem(storageKey(tournamentId));
    const tokenFromScoped = extractTokenFromPersonalLink(scopedLink);
    if (tokenFromScoped) {
      return buildPersonalLink(tokenFromScoped, tournamentId);
    }

    // The shared entry: kept from before #1030 (or outside a tournament's site). A link that names another
    // tournament is not this page's.
    const storedLink = tournamentId ? storage.getItem(PERSONAL_LINK_STORAGE_KEY) : null;
    const tokenFromLink = extractTokenFromPersonalLink(storedLink);
    const named = linkTournament(storedLink);
    if (tokenFromLink && (named === null || named === tournamentId)) {
      return buildPersonalLink(tokenFromLink, tournamentId);
    }

    const legacyToken = storage.getItem(LEGACY_PLAYER_TOKEN_KEY);
    const extractedLegacy = extractTokenFromPersonalLink(legacyToken);
    if (extractedLegacy) {
      return buildPersonalLink(extractedLegacy);
    }
  } catch {
    return null;
  }

  return null;
}

/**
 * Reads the player token from the stored personal link in `localStorage`.
 */
export function getStoredPersonalToken(): string | null {
  return extractTokenFromPersonalLink(getStoredPersonalLink());
}

/**
 * Removes any stored personal link from `localStorage`.
 */
export function clearStoredPersonalLink(): void {
  const storage = getStorage();
  if (!storage) return;

  try {
    const key = storageKey();
    storage.removeItem(key);
    // The shared entry goes too when it held this page's link (before #1030 every link was kept there).
    if (key !== PERSONAL_LINK_STORAGE_KEY) {
      const shared = storage.getItem(PERSONAL_LINK_STORAGE_KEY);
      const named = linkTournament(shared);
      if (named === null || named === pageTournamentId()) storage.removeItem(PERSONAL_LINK_STORAGE_KEY);
    } else {
      storage.removeItem(PERSONAL_LINK_STORAGE_KEY);
    }
    storage.removeItem(LEGACY_PLAYER_TOKEN_KEY);
    notifyPersonalLinkChanged();
  } catch {
    // Ignore storage errors
  }
}

/**
 * Resolves the personal link from an explicit token/link first, falling back to `localStorage`.
 */
export function resolvePersonalLink(explicitTokenOrLink?: string | null): string | null {
  const explicitToken = extractTokenFromPersonalLink(explicitTokenOrLink);
  if (explicitToken) {
    return buildPersonalLink(explicitToken);
  }
  return getStoredPersonalLink();
}

/**
 * React hook for reading and updating the browser-stored personal link
 * (used by the confirmation page and Player view tab).
 */
export function useStoredPersonalLink() {
  const [personalLink, setPersonalLink] = useState<string | null>(() => getStoredPersonalLink());

  useEffect(() => {
    const sync = () => {
      setPersonalLink(getStoredPersonalLink());
    };

    sync();

    const handleStorage = (event: StorageEvent) => {
      if (
        event.key === null ||
        event.key.startsWith(PERSONAL_LINK_STORAGE_KEY) ||
        event.key === LEGACY_PLAYER_TOKEN_KEY
      ) {
        sync();
      }
    };

    window.addEventListener('storage', handleStorage);
    window.addEventListener(PERSONAL_LINK_CHANGED_EVENT, sync);
    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener(PERSONAL_LINK_CHANGED_EVENT, sync);
    };
  }, []);

  const savePersonalLink = useCallback((linkOrToken: string) => {
    const saved = storePersonalLink(linkOrToken);
    setPersonalLink(getStoredPersonalLink() ?? saved);
    return saved;
  }, []);

  const clearPersonalLink = useCallback(() => {
    clearStoredPersonalLink();
    setPersonalLink(null);
  }, []);

  return {
    personalLink,
    token: extractTokenFromPersonalLink(personalLink),
    savePersonalLink,
    clearPersonalLink,
  };
}
