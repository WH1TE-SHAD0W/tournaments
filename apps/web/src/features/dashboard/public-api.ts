import { recordServerDate } from '@/features/tv/tv-clock';
import type {
  PublicFixture,
  PublicMatches,
  PublicStandings,
} from '../../../../server/src/modules/public/schemas';
import type { PublicTableSnapshot } from '../../../../server/src/modules/live/snapshot-schema';
import { api } from '@/lib/api';

/** The public shapes the tabs read (PLT-002, PRV-001): names, results, statuses and table labels only. */
export type { PublicFixture, PublicMatches, PublicStandings, PublicTableSnapshot };
export type PublicMatch = PublicMatches['matches'][number];
export type MatchFilter = 'playing' | 'upcoming' | 'finished';

export interface PublicDivisionRef {
  id: string;
  name: string;
}

/** Query keys of the tabs' own reads. Never a token or a name: only filters the visitor chose. */
export const dashboardKeys = {
  divisions: ['public', 'tournament', 'divisions'] as const,
  matches: (params: { filter: MatchFilter | null; divisionId: string | null; q: string }) =>
    ['public', 'matches', params] as const,
  matchesAll: ['public', 'matches'] as const,
  tableIds: ['public', 'tables', 'ids'] as const,
  tables: ['public', 'tables', 'list'] as const,
  progress: (tournamentId: string) => ['public', 'progress', tournamentId] as const,
};

/** Matches per page of the list (the server allows up to 100). */
export const MATCHES_PAGE_SIZE = 50;

/** The divisions of the tournament, from `GET /api/public/tournament` (id and name only). */
export async function fetchDivisions(): Promise<PublicDivisionRef[]> {
  const res = await api.api.public.tournament.$get();
  if (!res.ok) throw new Error('divisions');
  const body = (await res.json()) as { divisions?: Array<{ id: string; name: string }> };
  return (body.divisions ?? []).map(({ id, name }) => ({ id, name }));
}

/** One page of `GET /api/public/matches` (DSH-003): status filter, division, accent-insensitive search. */
export async function fetchMatches(
  params: { filter: MatchFilter | null; divisionId: string | null; q: string },
  offset: number,
  signal?: AbortSignal,
): Promise<PublicMatches> {
  const query: Record<string, string> = { limit: String(MATCHES_PAGE_SIZE), offset: String(offset) };
  if (params.filter) query.filter = params.filter;
  if (params.divisionId) query.divisionId = params.divisionId;
  if (params.q) query.q = params.q;
  const res = await api.api.public.matches.$get({ query: query as never }, { init: { signal } });
  if (!res.ok) throw new Error('matches');
  return (await res.json()) as PublicMatches;
}

/** `GET /api/public/standings` (DSH-004): every locked group of every division, with standings and fixtures. */
export async function fetchStandings(signal?: AbortSignal): Promise<PublicStandings> {
  const res = await api.api.public.standings.$get({ query: {} }, { init: { signal } });
  if (!res.ok) throw new Error('standings');
  return (await res.json()) as PublicStandings;
}

/** The ids of every table, from `GET /api/public/tables`, so the tabs can follow them all live (LIV-004 item 3). */
export async function fetchTableIds(signal?: AbortSignal): Promise<string[]> {
  const res = await api.api.public.tables.$get({}, { init: { signal } });
  if (!res.ok) throw new Error('tables');
  const body = (await res.json()) as { tables: Array<{ id: string }> };
  return body.tables.map((table) => table.id);
}

/**
 * `GET /api/public/tables` (DSH-002): every table with its status, the match in play (names, sets, points) and its
 * queue (names and the called flag). Public fields only: full names, never age or sex (PRV-001).
 */
export async function fetchTables(signal?: AbortSignal): Promise<PublicTableSnapshot[]> {
  const sentAt = Date.now();
  const res = await api.api.public.tables.$get({}, { init: { signal } });
  // DSH-002 item 3 (#1086): a timeout counts down in server time, from the answer's Date header (as the TV does).
  recordServerDate(res.headers?.get?.('date'), sentAt, Date.now());
  if (!res.ok) throw new Error('tables');
  const body = (await res.json()) as { tables: PublicTableSnapshot[] };
  return body.tables;
}
