// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ScoringScreen } from '../ScoringScreen';
import { refereeMatchesKey } from '../matches-query';
import { LiveProvider } from '@/lib/live/provider';
import { makeLiveClient } from './live-client';

// SCO-013 AC4 and LIV-005 AC3: a referee device that reloads or drops out resumes from the live state the list shows
// (score, sets, serve, timeout). The transport is a fake (`fetch`); the list comes from a fake typed client.

const mockGet = vi.fn();
const mockNavigate = vi.fn();
const mockBlocker: { status: 'idle' | 'blocked'; reset?: () => void; proceed?: () => void } = { status: 'idle' };
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mockNavigate,
  useRouter: () => ({ preloadRoute: async () => undefined, navigate: mockNavigate }),
  useBlocker: () => mockBlocker,
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
vi.mock('@/lib/api', () => ({
  api: { api: { referee: { matches: { $get: (...a: unknown[]) => mockGet(...a) } } } },
}));
const stableT = (key: string, options?: Record<string, unknown>) => (options ? `${key}${JSON.stringify(options)}` : key);
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: stableT }) }));

const fetchMock = vi.fn();

const match = (over: Record<string, unknown> = {}, score: Record<string, unknown> = {}) => ({
  id: 'm1', version: 3, status: 'in_play', stage: 'group', round: 1, queuePosition: 0, divisionName: 'Muži 18-35', groupName: 'Skupina A',
  playerA: { id: 'a', name: 'Jozef Horváth' }, playerB: { id: 'b', name: 'Mária Kováčová' }, refereeName: 'Dušan Hudák', lock: 'own',
  calledAt: null, noShowAt: null, bestOf: 3,
  score: { currentSet: 1, pointsA: 3, pointsB: 2, setsA: 0, setsB: 0, lastTapSeq: 5, timeoutEnd: null, games: [], firstServer: 'A', setStartedAt: null, matchStartedAt: null, ...score },
  ...over,
});

const listOf = (m: Record<string, unknown> | null) => ({ tables: [{ id: 't1', label: '1', status: 'in_play', matches: m ? [m] : [] }], rest: [], completed: [], serverTime: new Date().toISOString() });

function mountWith(m: Record<string, unknown> | null) {
  mockGet.mockResolvedValue({ json: async () => listOf(m) });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const live = makeLiveClient(client);
  render(
    <QueryClientProvider client={client}>
      <LiveProvider client={live.client}><ScoringScreen matchId="m1" /></LiveProvider>
    </QueryClientProvider>,
  );
  return { client };
}

const answer = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, headers: new Headers(), json: async () => body });
const panelA = () => screen.getByRole('button', { name: /panel_label.*Jozef Horváth/ }) as HTMLButtonElement;
const seqOf = (call: unknown[]) => (JSON.parse((call[1] as { body: string }).body) as { seq: number }).seq;
const tapCalls = () => fetchMock.mock.calls.filter((c) => String(c[0]).includes('/tap'));

beforeEach(() => {
  localStorage.clear();
  fetchMock.mockReset();
  mockGet.mockReset();
  mockNavigate.mockReset();
  mockBlocker.status = 'idle';
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('SCO-013 AC4: a reloaded referee device resumes mid-set from the live state', () => {
  it('SCO-013 AC4: after a reload the screen shows the live score and the next tap carries the sequence number after the last one', async () => {
    mountWith(match());
    await waitFor(() => expect(panelA().textContent).toMatch(/3/));
    fetchMock.mockResolvedValueOnce(answer(200, {
      tap: { seq: 6, version: 3, currentSet: 1, points: [4, 2], sets: [0, 0], server: 'B', setFinished: false, matchWon: false },
    }));
    fireEvent.click(panelA());
    await waitFor(() => expect(tapCalls()).toHaveLength(1));
    expect(seqOf(tapCalls()[0])).toBe(6);
  });

  it('SCO-013 AC4: a reload during a timeout counts down from the timeout end the list carries', async () => {
    mountWith(match({}, { timeoutEnd: new Date(Date.now() + 60_000).toISOString() }));
    expect(await screen.findByTestId('timeout-clock')).toBeTruthy();
    expect(screen.getByRole('dialog', { name: 'timeout.title' })).toBeTruthy();
  });

  it('SCO-013 AC4: a reload after the timeout has run out shows no countdown', async () => {
    mountWith(match({}, { timeoutEnd: new Date(Date.now() - 1_000).toISOString() }));
    await waitFor(() => expect(panelA().textContent).toMatch(/3/));
    expect(screen.queryByTestId('timeout-clock')).toBeNull();
  });
});

describe('LIV-005 AC3: a referee device that drops out catches up with the live state when the connection is back', () => {
  it('LIV-005 AC3: the list read after the connection returns replaces the stale score', async () => {
    const { client } = mountWith(match());
    await waitFor(() => expect(panelA().textContent).toMatch(/3/));
    // The server moved on while the phone was out of reach: version 4, the points are 5 to 2.
    mockGet.mockResolvedValue({ json: async () => listOf(match({ version: 4 }, { pointsA: 5, pointsB: 2, lastTapSeq: 7 })) });
    // The reconnect refetch (the list is read again, as lib/live and TanStack Query do on reconnect).
    await client.invalidateQueries({ queryKey: refereeMatchesKey });
    await waitFor(() => expect(panelA().textContent).toMatch(/5/));
  });
});
