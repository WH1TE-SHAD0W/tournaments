import { createContext, useContext, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { skipToken, useQuery } from '@tanstack/react-query';
import { queryClient as appQueryClient } from '../../queryClient';
import {
  createLiveClient,
  type LiveClient,
  type LiveConnectionState,
  type LiveTableLoader,
  type LiveTableStatus,
} from './client';
import { liveKeys } from './keys';
import type { LiveTableEntry } from './protocol';

/**
 * React side of the shared socket. A screen calls `useLiveTables(ids)` (the tables it shows) or
 * `useLiveAllTables(ids)` (TV, Groups, Playoffs: every table, given the list it knows) and reads the
 * data with ordinary queries under `liveKeys`. `useLiveTable(id)` does both for one table.
 * `useLiveConnection()` says whether the socket is open and since when, and `useLiveTableStatus(id)` says
 * whether a table's data is current; the polling while the socket is down is #318 and the offline badge
 * is #360, both built on these. The client already closes the socket for a hidden tab and checks the
 * socket is alive (part of #294), and keeps the seen sequence numbers and reloads on gaps (part of #295).
 */

let defaultClient: LiveClient | null = null;
let defaultLoader: LiveTableLoader | undefined;

/** Sets the loader of the table state (the snapshot route, #209) for the tab's shared client. */
export function configureLiveClient(options: { loadTable?: LiveTableLoader }): void {
  defaultLoader = options.loadTable;
}

/** The one client of this tab. */
export function getLiveClient(): LiveClient {
  defaultClient ??= createLiveClient({
    queryClient: appQueryClient,
    loadTable: (id, signal) => defaultLoader?.(id, signal) ?? null,
  });
  return defaultClient;
}

export const LiveContext = createContext<LiveClient | null>(null);

export function useLiveClient(): LiveClient {
  return useContext(LiveContext) ?? getLiveClient();
}

function useWatch(tableIds: readonly string[]): void {
  const client = useLiveClient();
  // Ids are plain [A-Za-z0-9_-], so a newline cannot occur in one.
  const key = [...new Set(tableIds)].join('\n');
  const handle = useRef<ReturnType<LiveClient['watch']> | null>(null);
  useEffect(() => {
    const h = client.watch([]);
    handle.current = h;
    return () => {
      h.release();
      handle.current = null;
    };
  }, [client]);
  useEffect(() => {
    handle.current?.update(key === '' ? [] : key.split('\n'));
  }, [client, key]);
}

/** Follow the tables this screen shows; the last screen to leave a table unsubscribes. */
export function useLiveTables(tableIds: readonly string[]): void {
  useWatch(tableIds);
}

/**
 * Follow every table (TV mode, Groups, Playoffs; LIV-004 item 3). Pass the ids of the table list; when a
 * table is added the list changes and the new table is followed from then on. Tables beyond 32 are not
 * followed (the server's limit).
 */
export function useLiveAllTables(tableIds: readonly string[]): void {
  useWatch(tableIds);
}

/** Follows one table and returns its cache entry (undefined until the first load). */
export function useLiveTable(tableId: string): LiveTableEntry | undefined {
  useWatch(useMemo(() => [tableId], [tableId]));
  return useQuery<LiveTableEntry>({
    queryKey: liveKeys.table(tableId),
    queryFn: skipToken, // filled by the live client, never fetched by the query itself
    staleTime: Infinity,
  }).data;
}

/** `'current'` while the socket is open and the table's data is up to date, else `'stale'` (also a refused table). */
export function useLiveTableStatus(tableId: string): LiveTableStatus {
  const client = useLiveClient();
  return useSyncExternalStore(
    client.subscribeTables,
    () => client.tableStatus(tableId),
    () => 'stale',
  );
}

/** Connected or not, and since when; the polling (#318) and the offline badge (#360) read this. */
export function useLiveConnection(): LiveConnectionState {
  const client = useLiveClient();
  return useSyncExternalStore(client.subscribeConnection, client.getConnection, client.getConnection);
}

