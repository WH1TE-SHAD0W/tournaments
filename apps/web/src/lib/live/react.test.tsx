// @vitest-environment jsdom
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createLiveClient, type LiveClient } from './client';
import { LiveProvider } from './provider';
import { useLiveConnection, useLiveTable, useLiveTables } from './hooks';
import { FakeSocket, fakeVisibility, score } from './test-support';

let client: LiveClient;
let qc: QueryClient;

function Table({ id }: { id: string }) {
  const entry = useLiveTable(id);
  return <p data-testid={`pts-${id}`}>{entry?.score ? entry.score.points.join(':') : '-'}</p>;
}
function Status() {
  const c = useLiveConnection();
  return <p data-testid="conn">{c.connected ? 'on' : 'off'}</p>;
}
function Other({ ids }: { ids: string[] }) {
  useLiveTables(ids);
  return null;
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.all = [];
  qc = new QueryClient();
  client = createLiveClient({
    queryClient: qc,
    url: 'ws://test.example/ws',
    createSocket: (u) => new FakeSocket(u),
    visibility: fakeVisibility(),
    loadTable: () => Promise.resolve({ seq: 0, score: null }),
  });
});
afterEach(() => {
  cleanup();
  client.dispose();
  vi.useRealTimers();
});

const wrap = (ui: React.ReactElement) => (
  <StrictMode>
    <QueryClientProvider client={qc}>
      <LiveProvider client={client}>{ui}</LiveProvider>
    </QueryClientProvider>
  </StrictMode>
);

describe('LIV-004 AC2: screens use the shared socket', () => {
  it('LIV-004 AC2: in React StrictMode (mount, unmount, mount) there is one socket and one subscription', async () => {
    render(wrap(<Table id="t1" />));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(FakeSocket.all).toHaveLength(1);
    act(() => FakeSocket.all[0]!.open());
    expect(FakeSocket.all[0]!.subscribes()).toEqual(['t1']);
  });

  it('LIV-004 AC2: two components show the same table; a score event reaches both; unmounting one keeps the subscription', async () => {
    const view = render(
      wrap(
        <>
          <Status />
          <Table id="t1" />
          <Other ids={['t1']} />
        </>,
      ),
    );
    await act(() => vi.advanceTimersByTimeAsync(0));
    const ws = FakeSocket.all[0]!;
    act(() => ws.open());
    await act(async () => {
      ws.ack('t1');
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByTestId('conn').textContent).toBe('on');
    act(() => ws.event(score('t1', 1, { points: [4, 2] })));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByTestId('pts-t1').textContent).toBe('4:2');
    view.rerender(
      wrap(
        <>
          <Status />
          <Table id="t1" />
        </>,
      ),
    );
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(ws.unsubscribes()).toEqual([]);
    view.rerender(wrap(<Status />));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(ws.closedByClient).toBe(1000);
    expect(screen.getByTestId('conn').textContent).toBe('off');
  });
});
