// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { createLiveClient, type LiveClient } from './client';
import { liveKeys } from './keys';
import { LiveProvider } from './provider';
import { useLiveDownPolling, useLiveTables } from './hooks';
import { FakeSocket, fakeVisibility } from './test-support';

let client: LiveClient;
let qc: QueryClient;
let visibility: ReturnType<typeof fakeVisibility>;
let fetches: number;

/** A screen that shows standings (asked through its query) and follows table t1 on the shared socket. */
function Standings() {
  const q = useQuery({
    queryKey: liveKeys.standings('d1'),
    queryFn: () => {
      fetches += 1;
      return Promise.resolve(fetches);
    },
  });
  useLiveTables(['t1']);
  useLiveDownPolling([liveKeys.standings()]);
  return <p data-testid="fetches">{q.data}</p>;
}

const wrap = (ui: React.ReactElement) => (
  <QueryClientProvider client={qc}>
    <LiveProvider client={client}>{ui}</LiveProvider>
  </QueryClientProvider>
);
const tick = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.all = [];
  qc = new QueryClient();
  visibility = fakeVisibility();
  fetches = 0;
  client = createLiveClient({
    queryClient: qc,
    url: 'ws://test.example/ws',
    createSocket: (u) => new FakeSocket(u),
    visibility,
    random: () => 0.5,
    loadTable: () => Promise.resolve({ seq: 0, score: null }),
  });
});
afterEach(() => {
  cleanup();
  client.dispose();
  vi.useRealTimers();
});

describe('LIV-006 AC1: a screen polls while the socket is down', () => {
  it('LIV-006 AC1: while the socket is down the same data is asked for again every 3 seconds', async () => {
    render(wrap(<Standings />));
    await tick();
    expect(fetches).toBe(1);
    await tick(3_000);
    expect(fetches).toBe(2);
    await tick(3_000);
    expect(fetches).toBe(3);
  });

  it('LIV-006 AC1: a hidden tab wants no socket and does not poll', async () => {
    visibility.set(false);
    render(wrap(<Standings />));
    await tick();
    await tick(9_000);
    expect(fetches).toBe(1);
  });
});

describe('LIV-006 AC2: polling stops when the socket reconnects', () => {
  it('LIV-006 AC2: once the socket is open again the polling stops', async () => {
    render(wrap(<Standings />));
    await tick();
    await tick(3_000);
    expect(fetches).toBe(2);
    act(() => FakeSocket.all[0]!.open());
    // The count is read only after `tick` has run the open's effects: fake timers and the awaited
    // act make the reads deterministic, so the comparison is exact and not a race with React.
    await tick();
    const before = fetches;
    await tick(12_000);
    expect(fetches).toBe(before);
  });

  it('LIV-006 AC2: when the socket drops again the polling starts again', async () => {
    render(wrap(<Standings />));
    await tick();
    act(() => FakeSocket.all[0]!.open());
    await tick();
    const connectedFetches = fetches;
    act(() => FakeSocket.all[0]!.serverClose(1006));
    await tick(3_000);
    expect(fetches).toBeGreaterThan(connectedFetches);
  });
});
