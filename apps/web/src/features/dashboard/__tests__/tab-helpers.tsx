import type { ReactNode } from 'react';
import { render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LiveProvider } from '@/lib/live/provider';
import type { LiveClient, LiveConnectionState } from '@/lib/live';

export function okJson(body: unknown) {
  return { ok: true, json: async () => body } as unknown as Response;
}

/**
 * A live client stand-in: records the tables a tab follows and lets a test set the connection. Table entries are
 * written straight into the query cache under `liveKeys.table(id)`, as the real client does.
 */
export function fakeLiveClient() {
  let state: LiveConnectionState = { connected: true, since: 0, wanted: true };
  const listeners = new Set<() => void>();
  const watched: string[][] = [];
  const client = {
    watch: (ids: readonly string[]) => {
      watched.push([...ids]);
      return {
        update: (next: readonly string[]) => watched.push([...next]),
        release: () => undefined,
      };
    },
    getConnection: () => state,
    subscribeConnection: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    tableStatus: () => 'current',
    subscribeTables: () => () => undefined,
    followedTables: () => watched.at(-1) ?? [],
    dispose: () => undefined,
  } as unknown as LiveClient;
  return {
    client,
    watched,
    setConnection(next: LiveConnectionState) {
      state = next;
      listeners.forEach((l) => l());
    },
  };
}

export function renderTab(ui: ReactNode, live = fakeLiveClient()) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const result = render(
    <QueryClientProvider client={queryClient}>
      <LiveProvider client={live.client}>{ui}</LiveProvider>
    </QueryClientProvider>,
  );
  return { ...result, queryClient, live };
}

/** A synthetic public fixture (names from docs/05-slovak.md). */
export function fixture(over: Record<string, unknown> = {}) {
  return {
    id: 'm1',
    stage: 'group',
    round: 1,
    status: 'scheduled',
    called: false,
    playerA: { id: 'p1', name: 'Mária Kováčová' },
    playerB: { id: 'p2', name: 'Peter Novák' },
    sets: [],
    setsWonA: null,
    setsWonB: null,
    winnerId: null,
    tableLabel: null,
    ...over,
  };
}
