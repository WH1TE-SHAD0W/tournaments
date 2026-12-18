import { api } from '@/lib/api';
import { RpcError } from '@/lib/rpc';

/** The server's tournament id format (`publicTournamentParamSchema`); anything else can never be a tournament. */
const TOURNAMENT_ID = /^[A-Za-z0-9_-]{1,64}$/;

export const tournamentSiteKeys = {
  exists: (id: string) => ['public', 'tournament-exists', id] as const,
};

/**
 * Whether tournament `id` exists: `GET /api/public/tournaments/:id` (DSH-010, API side). `false` only on the
 * server's definite `404` (unknown or deleted; an archived one still answers, ADM-012 item 1) or `400` (an id it
 * refuses). Any other failure (offline at the venue, a server restart) counts as found, so a referee or the TV is
 * never shown "not found" for a network problem.
 */
export async function fetchTournamentExists(id: string): Promise<boolean> {
  if (!TOURNAMENT_ID.test(id)) return false;
  try {
    await api.api.public.tournaments[':tournamentId'].$get({ param: { tournamentId: id } });
    return true;
  } catch (error) {
    if (error instanceof RpcError && (error.status === 404 || error.status === 400)) return false;
    return true;
  }
}
