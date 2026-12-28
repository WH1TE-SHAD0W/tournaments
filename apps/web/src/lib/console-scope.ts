/**
 * The console's chosen tournament (ADM-011 items 3 and 8) lives in the address only: `/admin/t/<id>/…`. Every admin
 * request a screen makes while such an address is open is sent to that tournament's routes on the server
 * (`/api/admin/<path>` → `/api/admin/t/<id>/<path>`), so the section screens keep calling the typed client as before
 * and act on the chosen tournament only. The routes that are not about one tournament (the list, create, archive and
 * delete under `/api/admin/tournaments`, the approvals under `/api/admin/accounts`, the database under `/api/admin/system`) are never rewritten, nor is a
 * request already addressed to a tournament.
 */

const CONSOLE_TOURNAMENT = /^\/admin\/t\/([^/?#]+)(?:[/?#]|$)/;
const ADMIN_API = '/api/admin/';
const NOT_PER_TOURNAMENT = new Set(['t', 'tournaments', 'accounts', 'system']);

/** The tournament id of a console address (`/admin/t/<id>/…`), or null outside a chosen tournament. */
export function consoleTournamentId(pathname: string): string | null {
  const match = CONSOLE_TOURNAMENT.exec(pathname);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]!);
  } catch {
    return null;
  }
}

/** `url` sent to tournament `tournamentId`'s routes when it is a per-tournament admin route; otherwise unchanged. */
export function scopeConsoleUrl(url: string, tournamentId: string | null): string {
  if (tournamentId === null) return url;
  const parsed = new URL(url, 'http://scope.invalid');
  if (!parsed.pathname.startsWith(ADMIN_API)) return url;
  const rest = parsed.pathname.slice(ADMIN_API.length);
  const first = rest.split('/')[0] ?? '';
  if (first === '' || NOT_PER_TOURNAMENT.has(first)) return url;
  const scoped = `${ADMIN_API}t/${encodeURIComponent(tournamentId)}/${rest}${parsed.search}${parsed.hash}`;
  return parsed.origin === 'http://scope.invalid' ? scoped : `${parsed.origin}${scoped}`;
}

/** The tournament of the page's current address (the browser's location), or null. */
export function currentConsoleTournamentId(): string | null {
  const pathname = typeof window === 'undefined' ? '' : window.location.pathname;
  return consoleTournamentId(pathname);
}
