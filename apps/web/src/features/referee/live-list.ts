import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useLiveConnection, useLiveTables } from '@/lib/live';
import { refereeMatchesKey } from './matches-query';

/**
 * Refetches of the list are spaced: a change schedules one refetch 2 s plus a random 0 to 1 s later, so changes
 * in a burst make one request, and ten phones that see the same change do not ask in step.
 */
export const LIVE_REFETCH_MS = 2_000;
export const LIVE_JITTER_MS = 1_000;

/**
 * Keeps the referee's list live through lib/live (SCO-002). It follows the tables the list shows, and the list is
 * refetched when a followed table's cached state changes (a score event, or a `match` or `queue` refresh: lib/live
 * reloads the table from its snapshot and writes the entry) and after every (re)connection. Only the public
 * functions of lib/live are used.
 */
export function useRefereeListLive(tableIds: readonly string[]): void {
  const queryClient = useQueryClient();
  const connection = useLiveConnection();
  useLiveTables(tableIds);

  const shown = useRef<Set<string>>(new Set());
  useEffect(() => {
    shown.current = new Set(tableIds);
  }, [tableIds]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const refetch = () => {
      timer = null;
      void queryClient.invalidateQueries({ queryKey: refereeMatchesKey });
    };
    const schedule = () => {
      if (timer === null) timer = setTimeout(refetch, LIVE_REFETCH_MS + Math.random() * LIVE_JITTER_MS);
    };
    const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
      // `setQueryData` (lib/live writes every table entry this way) reports as an 'updated' event with a 'success' action.
      if (event.type !== 'updated' || event.action.type !== 'success') return;
      const key = event.query.queryKey;
      if (key[0] === 'live' && key[1] === 'table' && typeof key[2] === 'string' && shown.current.has(key[2])) schedule();
    });
    // Every time the socket comes back, what was missed is fetched again (spaced like the rest).
    if (connection.connected) schedule();
    return () => {
      unsubscribe();
      if (timer !== null) clearTimeout(timer);
    };
    // The connection's `since` changes on every (re)connection; it is what re-runs this effect.
  }, [queryClient, connection.connected, connection.since]);
}
