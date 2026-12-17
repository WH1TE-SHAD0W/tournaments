import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useLiveConnection, useLiveTables } from '@/lib/live';
import { refereeMatchesKey } from './matches-query';

/** Several score events in this window refetch the list once. */
export const LIVE_COALESCE_MS = 500;

/**
 * Keeps the referee's list live through lib/live (SCO-002). It follows the tables the list shows, and the list is
 * refetched when a followed table's cached state changes (a score event, or a refresh that lib/live writes into
 * the entry) and once after every (re)connection. Only the public functions of lib/live are used.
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
      if (timer === null) timer = setTimeout(refetch, LIVE_COALESCE_MS);
    };
    const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
      // `setQueryData` (lib/live writes every table entry this way) reports as an 'updated' event with a 'success' action.
      if (event.type !== 'updated' || event.action.type !== 'success') return;
      const key = event.query.queryKey;
      if (key[0] === 'live' && key[1] === 'table' && typeof key[2] === 'string' && shown.current.has(key[2])) schedule();
    });
    return () => {
      unsubscribe();
      if (timer !== null) clearTimeout(timer);
    };
  }, [queryClient]);

  // Every time the socket comes back, what was missed is fetched again.
  useEffect(() => {
    if (connection.connected) void queryClient.invalidateQueries({ queryKey: refereeMatchesKey });
  }, [connection.connected, connection.since, queryClient]);
}
