import { queryOptions } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { getDeviceId } from '@/lib/device';
import { recordServerTime } from './server-clock';

/**
 * The referee's match list (SCO-002): the one place that knows the query key and the loader. Live updates come
 * from lib/live (`live-list.ts`): a score event, a `match` or `queue` refresh (the table is reloaded from its
 * snapshot, LIV-005) and a reconnect each refetch the list, spaced by a jitter. The timer below is only a fallback
 * for a socket that looks open but is not delivering: 60 s while it is up, 3 s while it is down.
 */
export const refereeMatchesKey = ['referee', 'matches'] as const;

export const FALLBACK_REFRESH_MS = 60_000;
/** While the socket is down the list is fetched this often (the rule for screens without a live connection). */
export const DOWN_REFRESH_MS = 3_000;

export async function loadRefereeMatches() {
  // The device id goes in a header (a GET has no body); the server only compares it with the lock.
  const sentAt = Date.now();
  const res = await api.api.referee.matches.$get({}, { headers: { 'x-device-id': getDeviceId() } });
  const data = await res.json();
  // SCO-014 AC2: the server's time in the answer sets the clock offset (middle of the request).
  if (data && typeof data.serverTime === 'string') recordServerTime(data.serverTime, sentAt, Date.now());
  return data;
}

export type RefereeMatches = Awaited<ReturnType<typeof loadRefereeMatches>>;
export type RefereeMatch = RefereeMatches['rest'][number];
/** A completed match the referee may still correct (SCO-012 AC1); from the list's `completed` part. */
export type RefereeCompletedMatch = RefereeMatches['completed'][number];

export const refereeMatchesOptions = () =>
  queryOptions({
    queryKey: refereeMatchesKey,
    queryFn: loadRefereeMatches,
    refetchInterval: FALLBACK_REFRESH_MS,
    refetchIntervalInBackground: false,
    // A 401 means the session ended: do not retry it, the screen goes back to the PIN.
    retry: (count, err) => !(err instanceof Error && 'status' in err && (err as { status: number }).status === 401) && count < 1,
  });
