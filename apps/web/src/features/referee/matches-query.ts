import { queryOptions } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { getDeviceId } from '@/lib/device';

/**
 * The referee's match list (SCO-002): the one place that knows the query key and the loader. For now the list
 * is refreshed by a timer while the page is visible; the live subscription (lib/live) replaces `refetchInterval`
 * here and nothing else changes.
 */
export const refereeMatchesKey = ['referee', 'matches'] as const;

export const REFRESH_MS = 3000;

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
    refetchInterval: REFRESH_MS,
    refetchIntervalInBackground: false,
    // A 401 means the session ended: do not retry it, the screen goes back to the PIN.
    retry: (count, err) => !(err instanceof Error && 'status' in err && (err as { status: number }).status === 401) && count < 1,
  });
