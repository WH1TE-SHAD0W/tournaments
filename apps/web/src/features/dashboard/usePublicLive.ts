import { useEffect, useMemo, useRef } from 'react';
import { skipToken, useQueries, useQuery } from '@tanstack/react-query';
import {
  useLiveAllTables,
  useLiveConnection,
  liveKeys,
  type LiveScore,
  type LiveTableEntry,
} from '@/lib/live';
import { dashboardKeys, fetchTableIds } from './public-api';

/** A burst of changes (a refresh on several tables) costs one new read after this long. */
export const PUBLIC_RELOAD_DELAY_MS = 400;
/** Each phone adds up to this much at random, so 250 viewers do not ask in the same instant. */
export const PUBLIC_RELOAD_JITTER_MS = 600;
/** While the socket is down the tab reads its data again this often (LIV-006). */
export const PUBLIC_DOWN_POLL_MS = 3_000;

const sameScore = (a: LiveScore | null, b: LiveScore | null) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Whether a change of one table's live entry needs the tab's list read again. A score event moves the sequence
 * number by one and only changes the points of the set in play: that is merged on screen (`liveScores`). A set that
 * ends, another match or none, a refresh (same score, new sequence number) or a gap in the numbers reads again.
 */
export function entryNeedsReload(previous: LiveTableEntry | undefined, next: LiveTableEntry | undefined): boolean {
  if (!next || !previous) return false;
  if (next.seq <= previous.seq) return false;
  if (next.seq !== previous.seq + 1) return true;
  if (sameScore(previous.score, next.score)) return true;
  if (!previous.score || !next.score) return true;
  if (previous.score.match !== next.score.match) return true;
  return previous.score.sets[0] !== next.score.sets[0] || previous.score.sets[1] !== next.score.sets[1];
}

/**
 * Keeps a public tab live (DSH-001 item 2): follows every table through the shared socket (`lib/live`), returns the
 * live score of each match in play by match id, and calls `reload` (debounced, with a random delay per phone) when a
 * table changed more than its points. While the socket is down `reload` runs every 3 s (LIV-006); when it opens
 * again `reload` runs once, since events may have been missed.
 */
export function usePublicLive(reload: () => void): Map<string, LiveScore> {
  const tableIds = useQuery({
    queryKey: dashboardKeys.tableIds,
    queryFn: ({ signal }) => fetchTableIds(signal),
    staleTime: 60_000,
  });
  const ids = useMemo(() => tableIds.data ?? [], [tableIds.data]);
  useLiveAllTables(ids);

  const entries = useQueries({
    queries: ids.map((id) => ({ queryKey: liveKeys.table(id), queryFn: skipToken, staleTime: Infinity })),
    combine: (results) => results.map((result) => result.data as LiveTableEntry | undefined),
  });

  const reloadRef = useRef(reload);
  useEffect(() => {
    reloadRef.current = reload;
  }, [reload]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previous = useRef(new Map<string, LiveTableEntry | undefined>());
  useEffect(() => {
    let changed = false;
    ids.forEach((id, index) => {
      const next = entries[index];
      if (entryNeedsReload(previous.current.get(id), next)) changed = true;
      previous.current.set(id, next);
    });
    if (changed && timer.current === null) {
      timer.current = setTimeout(() => {
        timer.current = null;
        reloadRef.current();
      }, PUBLIC_RELOAD_DELAY_MS + Math.random() * PUBLIC_RELOAD_JITTER_MS);
    }
  }, [ids, entries]);
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  const connection = useLiveConnection();
  const down = connection.wanted && !connection.connected;
  useEffect(() => {
    if (!down) return;
    const id = setInterval(() => reloadRef.current(), PUBLIC_DOWN_POLL_MS);
    return () => clearInterval(id);
  }, [down]);
  const wasConnected = useRef(connection.connected);
  useEffect(() => {
    if (connection.connected && !wasConnected.current) reloadRef.current();
    wasConnected.current = connection.connected;
  }, [connection.connected]);

  return useMemo(() => {
    const scores = new Map<string, LiveScore>();
    for (const entry of entries) if (entry?.score) scores.set(entry.score.match, entry.score);
    return scores;
  }, [entries]);
}
