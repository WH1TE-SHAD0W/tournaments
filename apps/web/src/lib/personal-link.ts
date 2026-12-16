import { useCallback, useEffect, useState } from 'react';

export const PERSONAL_LINK_STORAGE_KEY = 'rally_player_link';
export const LEGACY_PLAYER_TOKEN_KEY = 'rally_player_token';
const PERSONAL_LINK_CHANGED_EVENT = 'rally:personal-link-changed';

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
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('?')
  ) {
    try {
      const urlInput = trimmed.startsWith('?') ? `/player${trimmed}` : trimmed;
      const parsed = new URL(urlInput, 'http://localhost');
      if (parsed.pathname !== '/player') {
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
 * Builds the canonical relative personal link `/player?token=<token>`.
 */
export function buildPersonalLink(token: string): string {
  const trimmed = token.trim();
  if (!trimmed) return '';
  return `/player?token=${encodeURIComponent(trimmed)}`;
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
 * Stores the player's personal link (`/player?token=<token>`) in `localStorage`.
 * Returns the stored link, or `null` if the input does not contain a valid token.
 */
export function storePersonalLink(linkOrToken: string): string | null {
  const token = extractTokenFromPersonalLink(linkOrToken);
  if (!token) return null;

  const link = buildPersonalLink(token);
  if (typeof globalThis.localStorage !== 'undefined') {
    try {
      globalThis.localStorage.setItem(PERSONAL_LINK_STORAGE_KEY, link);
      notifyPersonalLinkChanged();
    } catch {
      // Ignore storage errors (e.g. private browsing / quota exceeded)
    }
  }
  return link;
}

/**
 * Reads the stored personal link (`/player?token=<token>`) from `localStorage`.
 * Falls back to the legacy `rally_player_token` key if present.
 */
export function getStoredPersonalLink(): string | null {
  if (typeof globalThis.localStorage === 'undefined') {
    return null;
  }

  try {
    const storedLink = globalThis.localStorage.getItem(PERSONAL_LINK_STORAGE_KEY);
    const tokenFromLink = extractTokenFromPersonalLink(storedLink);
    if (tokenFromLink) {
      return buildPersonalLink(tokenFromLink);
    }

    const legacyToken = globalThis.localStorage.getItem(LEGACY_PLAYER_TOKEN_KEY);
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
  if (typeof globalThis.localStorage === 'undefined') {
    return;
  }

  try {
    globalThis.localStorage.removeItem(PERSONAL_LINK_STORAGE_KEY);
    globalThis.localStorage.removeItem(LEGACY_PLAYER_TOKEN_KEY);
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
        event.key === PERSONAL_LINK_STORAGE_KEY ||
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
