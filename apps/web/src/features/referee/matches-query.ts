import { queryOptions } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { getDeviceId } from '@/lib/device';

/**
 * The referee's match list (SCO-002): the one place that knows the query key and the loader. Live updates come
 * from lib/live (`live-list.ts`): score events and reconnects refetch it, spaced by a jitter. The fallback timer
 * is needed because lib/live does not yet tell a screen about a `match` or `queue` refresh when no table entry is
 * cached and no snapshot loader exists (the table snapshot, #209). When #209 is in main, this timer can go to about
 * 60 s; until then it stays at 15 s while the socket is up.
 */
export const refereeMatchesKey = ['referee', 'matches'] as const;

export const FALLBACK_REFRESH_MS = 15_000;
/** While the socket is down the list is fetched this often (the rule for screens without a live connection). */
export const DOWN_REFRESH_MS = 3_000;

export async function loadRefereeMatches() {
  // The device id goes in a header (a GET has no body); the server only compares it with the lock.
  const res = await api.api.referee.matches.$get({}, { headers: { 'x-device-id': getDeviceId() } });
  return await res.json();
}

export type RefereeMatches = Awaited<ReturnType<typeof loadRefereeMatches>>;
export type RefereeMatch = RefereeMatches['rest'][number];

export const refereeMatchesOptions = () =>
  queryOptions({
    queryKey: refereeMatchesKey,
    queryFn: loadRefereeMatches,
    refetchInterval: FALLBACK_REFRESH_MS,
    refetchIntervalInBackground: false,
    // A 401 means the session ended: do not retry it, the screen goes back to the PIN.
    retry: (count, err) => !(err instanceof Error && 'status' in err && (err as { status: number }).status === 401) && count < 1,
  });
