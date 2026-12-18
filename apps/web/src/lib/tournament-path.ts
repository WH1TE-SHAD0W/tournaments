/**
 * The tournament a public page belongs to (DSH-001 item 4, #1030): every public, TV, registration, player and
 * referee page lives under `/t/<id>/…`, and the id in the address decides which tournament's endpoints it calls.
 *
 * One place reads it, from the address itself, so that the API client (`lib/rpc.ts`), the live socket
 * (`lib/live/client.ts`), the referee's own requests and the links all agree with the page the visitor is on.
 */

/** A tournament id as the server accepts it in a path (`publicTournamentParamSchema`). */
const TOURNAMENT_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** `/t/<id>` and anything below it. */
const TOURNAMENT_PAGE = /^\/t\/([^/?#]+)(?:[/?#]|$)/;

/** The tournament id of a page address, or null outside `/t/<id>/…` (the admin console, `/`, `/turnaje`). */
export function tournamentIdOfPath(pathname: string): string | null {
  const match = TOURNAMENT_PAGE.exec(pathname);
  if (!match) return null;
  let id: string;
  try {
    id = decodeURIComponent(match[1]!);
  } catch {
    return null;
  }
  return TOURNAMENT_ID.test(id) ? id : null;
}

/** The tournament id of the page open now, or null. */
export function pageTournamentId(): string | null {
  const pathname = globalThis.location?.pathname;
  return typeof pathname === 'string' ? tournamentIdOfPath(pathname) : null;
}

/**
 * The page's tournament id for links and navigation inside a tournament's site, or `''` outside one. It reads the
 * address, not the router, so that it gives the same answer as the API client. The site's pages remount when the
 * tournament in the address changes.
 */
export function useTournamentId(): string {
  return pageTournamentId() ?? '';
}

/** The API paths that have a per-tournament form; every other path (admin, auth, the tournament list) is left alone. */
function scopedApiPath(path: string, id: string): string | null {
  const t = encodeURIComponent(id);
  // Already scoped, or the platform-wide list and header of tournaments (DSH-009, DSH-010).
  if (path.startsWith('/api/public/t/') || path.startsWith('/api/referee/t/')) return null;
  if (path === '/api/public/tournaments' || path.startsWith('/api/public/tournaments/')) return null;
  if (path.startsWith('/api/public/')) return `/api/public/t/${t}/${path.slice('/api/public/'.length)}`;
  if (path === '/api/register') return `/api/public/t/${t}/register`;
  if (path === '/api/player') return `/api/public/t/${t}/player`;
  if (path === '/api/referee' || path.startsWith('/api/referee/')) return `/api/referee/t/${t}${path.slice('/api/referee'.length)}`;
  return null;
}

/**
 * The request address for tournament `id`: a public, registration, player or referee API path becomes that
 * tournament's (`/api/public/tables` → `/api/public/t/<id>/tables`, `/api/register` → `/api/public/t/<id>/register`,
 * `/api/player` → `/api/public/t/<id>/player`, `/api/referee/x` → `/api/referee/t/<id>/x`). The query string and an
 * absolute origin are kept. With no id, or for any other path, the address is returned as it was.
 */
export function scopeApiUrl(url: string, id: string | null): string {
  if (!id) return url;
  const absolute = /^[a-z][a-z0-9+.-]*:\/\//i.test(url);
  let parsed: URL;
  try {
    parsed = new URL(url, 'http://relative.invalid');
  } catch {
    return url;
  }
  const scoped = scopedApiPath(parsed.pathname, id);
  if (scoped === null) return url;
  const rest = `${scoped}${parsed.search}${parsed.hash}`;
  return absolute ? `${parsed.origin}${rest}` : rest;
}

/** `scopeApiUrl` for the page open now: what every request of the web app goes through. */
export function scopeApiUrlToPage(url: string): string {
  return scopeApiUrl(url, pageTournamentId());
}
