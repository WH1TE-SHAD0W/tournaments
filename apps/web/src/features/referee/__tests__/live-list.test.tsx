// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RefereeMatchList } from '../MatchList';
import { LiveProvider } from '@/lib/live/provider';
import { FakeSocket, refresh, score } from '@/lib/live/test-support';
import { snapshotLoader } from '@/lib/live/snapshot-loader';
import type { LiveTableLoader } from '@/lib/live/client';
import { makeLiveClient } from './live-client';
import { LIVE_JITTER_MS, LIVE_REFETCH_MS } from '../live-list';

// The list refetches LIVE_REFETCH_MS plus up to LIVE_JITTER_MS after a change. Wait longer than that worst case, so a
// high jitter draw is not mistaken for a missing refetch (the assertion itself is unchanged).
const LIVE_REFETCH_WAIT_MS = LIVE_REFETCH_MS + LIVE_JITTER_MS + 2_000;

const mockNavigate = vi.fn();
const mockGet = vi.fn();

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mockNavigate,
  useRouter: () => ({ preloadRoute: async () => undefined, navigate: mockNavigate }),
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
const stableT = (key: string, options?: Record<string, unknown>) => (options ? `${key}${JSON.stringify(options)}` : key);
const translation = { t: stableT };
vi.mock('react-i18next', () => ({ useTranslation: () => translation }));
vi.mock('@/lib/api', () => ({
  api: { api: { referee: { matches: { $get: (...a: unknown[]) => mockGet(...a), ':id': { start: { $post: vi.fn() } } } } } },
}));

const match = (over: Record<string, unknown> = {}) => ({
  id: 'm1', version: 3, status: 'in_play', stage: 'group', round: 1, queuePosition: 1, divisionName: 'Muži 18-35', groupName: 'Skupina A',
  playerA: { id: 'a', name: 'Jozef Horváth' }, playerB: { id: 'b', name: 'Mária Kováčová' }, refereeName: null, lock: 'none', score: null, ...over,
});
const reply = (tables: unknown[]) => ({ json: async () => ({ tables, rest: [] }) });

describe('SCO-002: the referee list follows lib/live', () => {
  beforeEach(() => {
    FakeSocket.all = [];
    vi.clearAllMocks();
    mockGet.mockResolvedValue(reply([{ id: 't1', label: '1', status: 'in_play', matches: [match()] }]));
  });
  afterEach(() => cleanup());

  function renderLive(loadTable?: LiveTableLoader) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const live = makeLiveClient(client, loadTable);
    render(
      <QueryClientProvider client={client}>
        <LiveProvider client={live.client}><RefereeMatchList /></LiveProvider>
      </QueryClientProvider>,
    );
    return live;
  }

  it('SCO-002 AC3: a score event on a table the list shows refetches the list, so the live score is current', async () => {
    renderLive();
    await screen.findByText(/Jozef Horváth/);
    await waitFor(() => expect(FakeSocket.all.length).toBeGreaterThan(0));
    const socket = FakeSocket.all[FakeSocket.all.length - 1];
    socket.open();
    socket.ack('t1');
    const before = mockGet.mock.calls.length;
    socket.event(score('t1', 1));
    await waitFor(() => expect(mockGet.mock.calls.length).toBeGreaterThan(before), { timeout: LIVE_REFETCH_WAIT_MS });
  });

  it('SCO-002 AC3: the first connection of the socket refetches the list once, so nothing sent before it is missed', async () => {
    renderLive();
    await screen.findByText(/Jozef Horváth/);
    await waitFor(() => expect(FakeSocket.all.length).toBeGreaterThan(0));
    const before = mockGet.mock.calls.length;
    FakeSocket.all[FakeSocket.all.length - 1].open();
    await waitFor(() => expect(mockGet.mock.calls.length).toBeGreaterThan(before), { timeout: LIVE_REFETCH_WAIT_MS });
  });

  it('SCO-002 AC3: a match event reloads the table from its snapshot and the list shows the new match within a few seconds, not on the timer', async () => {
    // The app's loader (snapshotLoader) with a fake RPC client: it answers the snapshot route with the sequence number.
    let snapshotSeq = 0;
    const snapshotGet = vi.fn(async () => ({ json: async () => ({ seq: snapshotSeq, current: null }) }));
    const rpc = { api: { public: { tables: { ':id': { $get: snapshotGet } } } } } as unknown as Parameters<typeof snapshotLoader>[0];
    let changed = false;
    mockGet.mockImplementation(async () => reply(changed
      ? [{ id: 't1', label: '1', status: 'in_play', matches: [match({ id: 'm2', playerA: { id: 'c', name: 'Peter Novák' } })] }]
      : [{ id: 't1', label: '1', status: 'in_play', matches: [match()] }]));
    renderLive(snapshotLoader(rpc));
    await screen.findByText(/Jozef Horváth/);
    await waitFor(() => expect(FakeSocket.all.length).toBeGreaterThan(0));
    const socket = FakeSocket.all[FakeSocket.all.length - 1];
    socket.open();
    socket.ack('t1');
    await waitFor(() => expect(snapshotGet).toHaveBeenCalled());
    // The loaded snapshot writes the table's entry, which asks for a list refetch; let that one happen first.
    await waitFor(() => expect(mockGet.mock.calls.length).toBeGreaterThan(1), { timeout: 8000 });
    const before = mockGet.mock.calls.length;
    changed = true;
    snapshotSeq = 1;
    socket.event(refresh('t1', 1, 'match'));
    await waitFor(() => expect(mockGet.mock.calls.length).toBeGreaterThan(before), { timeout: 8000 });
    expect(await screen.findByText(/Peter Novák/, {}, { timeout: 8000 })).toBeTruthy();
    expect(snapshotGet.mock.calls.length).toBeGreaterThan(1);
  }, 20_000);
});
