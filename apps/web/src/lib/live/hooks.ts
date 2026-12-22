import { createContext, useContext, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { skipToken, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { queryClient as appQueryClient } from '../../queryClient';
import {
  createLiveClient,
  LIVE_LIMITS,
  type LiveClient,
  type LiveConnectionState,
  type LivePlayerHandlers,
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
 * whether a table's data is current. While the socket is down the client loads the watched tables again
 * every 3 s (LIV-006); `useLiveDownPolling(keys)` does the same for shared queries (#318). The offline
 * badge is #360, built on these. The client already closes the socket for a hidden tab and checks the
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

/** How often a screen asks again for its data while the socket is down (LIV-006 item 1). */
export const LIVE_DOWN_POLL_MS = LIVE_LIMITS.downPollMs;

/**
 * LIV-006 AC1/AC2: while a socket is wanted (something is watched and the tab is visible) and down, the
 * queries under `queryKeys` are asked again every 3 s; the polling stops when the socket is open again, and
 * a hidden tab does not poll. Only active queries are asked, and an answer still on its way is not cancelled.
 */
export function useLiveDownPolling(queryKeys: readonly QueryKey[]): void {
  const queryClient = useQueryClient();
  const { wanted, connected } = useLiveConnection();
  const down = wanted && !connected;
  const keysJson = JSON.stringify(queryKeys);
  useEffect(() => {
    if (!down) return;
    const keys = JSON.parse(keysJson) as QueryKey[];
    const timer = setInterval(() => {
      for (const queryKey of keys) {
        void queryClient.refetchQueries({ queryKey, type: 'active' }, { cancelRefetch: false });
      }
    }, LIVE_DOWN_POLL_MS);
    return () => clearInterval(timer);
  }, [down, keysJson, queryClient]);
}


/**
 * LIV-011: follows the servings of the player whose personal-link token this is (the player's own page only), while
 * the page is mounted. Returns whether the subscription is confirmed on the open socket; while it is not, the page
 * keeps its own check (SPN-009 item 4). The handlers may change on every render.
 */
export function useLivePlayer(token: string | null, handlers: LivePlayerHandlers): boolean {
  const client = useLiveClient();
  const current = useRef(handlers);
  useEffect(() => {
    current.current = handlers;
  });
  useEffect(() => {
    if (!token) return;
    const handle = client.followPlayer(token, {
      onServing: (at) => current.current.onServing(at),
      onSubscribed: () => current.current.onSubscribed(),
    });
    return () => handle.release();
  }, [client, token]);
  const status = useSyncExternalStore(client.subscribePlayer, client.playerStatus, () => 'off' as const);
  return token !== null && status === 'confirmed';
}
