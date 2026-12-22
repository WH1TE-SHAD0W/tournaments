// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest';
import { act, cleanup, render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ScoringScreen } from '../ScoringScreen';
import { LiveProvider } from '@/lib/live/provider';
import { makeLiveClient } from './live-client';
import { servingIndex } from '../serve';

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

type Games = { index: number; pointsA: number; pointsB: number }[];
const match = (over: { points?: [number, number]; currentSet?: number; games?: Games; firstServer?: 'A' | 'B'; bestOf?: number } = {}) => ({
  id: 'm1', version: 3, status: 'in_play', stage: 'group', round: 1, queuePosition: 0, divisionName: 'Muži 18-35', groupName: 'Skupina A',
  playerA: { id: 'a', name: 'Jozef Horváth' }, playerB: { id: 'b', name: 'Mária Kováčová' }, refereeName: 'Dušan Hudák', lock: 'own',
  calledAt: null, noShowAt: null, bestOf: over.bestOf ?? 5,
  score: {
    currentSet: over.currentSet ?? 1,
    pointsA: over.points?.[0] ?? 0,
    pointsB: over.points?.[1] ?? 0,
    setsA: (over.games ?? []).filter((g) => g.pointsA > g.pointsB).length,
    setsB: (over.games ?? []).filter((g) => g.pointsB > g.pointsA).length,
    lastTapSeq: 5,
    games: over.games ?? [],
    firstServer: over.firstServer ?? 'A',
    setStartedAt: null,
    matchStartedAt: null,
  },
});

function renderScreen(m: ReturnType<typeof match>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mockGet.mockResolvedValue({ json: async () => ({ tables: [{ id: 't1', label: '1', status: 'in_play', matches: [m] }], rest: [], serverTime: new Date().toISOString() }) });
  const live = makeLiveClient(client);
  return render(
    <QueryClientProvider client={client}>
      <LiveProvider client={live.client}><ScoringScreen matchId="m1" /></LiveProvider>
    </QueryClientProvider>,
  );
}

/** The side that shows the serve marker (A or B), read from the panel's accessible name. */
async function servingSide(): Promise<"A" | "B" | null> {
  const chip = await screen.findByTestId("serving").catch(() => null);
  if (!chip) return null;
  return chip.closest("button")?.getAttribute("aria-label")?.includes("Jozef Horváth") ? "A" : "B";
}

const panelA = () => screen.getByRole('button', { name: /panel_label.*Jozef Horváth/ });
const panelB = () => screen.getByRole('button', { name: /panel_label.*Mária Kováčová/ });

beforeEach(() => {
  // Waiting taps are kept per match and device (SCO-013 AC1): a test must not find the taps of another one.
  localStorage.clear();
  fetchMock.mockReset();
  mockGet.mockReset();
  mockNavigate.mockReset();
  mockBlocker.status = 'idle';
  // Taps stay pending: the shown score (confirmed plus waiting taps) is what the serve follows.
  fetchMock.mockImplementation(() => new Promise(() => undefined));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('SCO-005 AC2: the serve is shown on the panel of the player who serves', () => {
  it('SCO-005 AC2: at 0-0 the first server is shown; the marker is on that player only', async () => {
    renderScreen(match({ firstServer: 'A' }));
    await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ });
    expect(await servingSide()).toBe('A');
    expect(screen.getAllByTestId('serving')).toHaveLength(1);
  });

  it('SCO-005 AC2: the serve changes every 2 points: 1-0 A, 2-0 B, 2-1 B, 2-2 A', async () => {
    renderScreen(match({ firstServer: 'A' }));
    fireEvent.click(await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ }));
    expect(await servingSide()).toBe('A');
    fireEvent.click(panelA());
    expect(await servingSide()).toBe('B');
    fireEvent.click(panelB());
    expect(await servingSide()).toBe('B');
    fireEvent.click(panelB());
    expect(await servingSide()).toBe('A');
  });

  it('SCO-005 AC2: a won match shows no serve marker (the score is decided)', async () => {
    renderScreen(match({ firstServer: 'A', bestOf: 3, currentSet: 3, games: [{ index: 1, pointsA: 11, pointsB: 9 }, { index: 2, pointsA: 11, pointsB: 9 }] }));
    await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ });
    expect(screen.queryByTestId('serving')).toBeNull();
  });

  it('RUL-002 AC2: from 10-10 the serve changes every point', async () => {
    renderScreen(match({ firstServer: 'A', points: [10, 10] }));
    expect(await servingSide()).toBe('A');
    fireEvent.click(await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ }));
    expect(await servingSide()).toBe('B');
  });

  it('RUL-002 AC3: the first server of the next set is the other player than in the set before', async () => {
    renderScreen(match({ firstServer: 'A', currentSet: 2, games: [{ index: 1, pointsA: 11, pointsB: 9 }] }));
    expect(await servingSide()).toBe('B');
  });

  it('RUL-002 AC4: after an undo the serve is the one of the restored score', async () => {
    renderScreen(match({ firstServer: 'A', points: [2, 0] }));
    expect(await servingSide()).toBe('B');
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({ undo: { seq: 6, version: 3, currentSet: 1, points: [1, 0], sets: [0, 0], server: 'A', reopened: false, setFinished: false, matchWon: false } }),
    });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'score.undo' })));
    expect(await screen.findByText('score.undo_done')).toBeTruthy();
    expect(await servingSide()).toBe('A');
  });
});

describe('RUL-002 AC1: the serve is the function of the stored first server, the set index and the score', () => {
  it('RUL-002 AC1: servingIndex reads the rules function (the stored first server, the set and the points)', () => {
    expect(servingIndex({ firstServer: 'A', setIndex: 0, points: [0, 0], bestOf: 5 })).toBe(0);
    expect(servingIndex({ firstServer: 'A', setIndex: 0, points: [2, 0], bestOf: 5 })).toBe(1);
    expect(servingIndex({ firstServer: 'B', setIndex: 1, points: [0, 0], bestOf: 5 })).toBe(0);
    expect(servingIndex({ firstServer: 'A', setIndex: 0, points: [10, 10], bestOf: 5 })).toBe(0);
    expect(servingIndex({ firstServer: 'A', setIndex: 0, points: [11, 10], bestOf: 5 })).toBe(1);
  });

  it('RUL-002 AC1: without a stored first server (no live row) no serve is shown', async () => {
    const m = match();
    renderScreen({ ...m, score: { ...m.score, firstServer: undefined as unknown as 'A' } });
    await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ });
    expect(screen.queryByTestId('serving')).toBeNull();
  });
});

