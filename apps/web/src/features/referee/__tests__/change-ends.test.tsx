// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ScoringScreen } from '../ScoringScreen';
import { pastChangeOfEnds, reachesChangeOfEnds, type EndsScore } from '../sides';
import { LiveProvider } from '@/lib/live/provider';
import { makeLiveClient } from './live-client';

const mockGet = vi.fn();
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useRouter: () => ({ preloadRoute: async () => undefined, navigate: vi.fn() }),
  useBlocker: () => ({ status: 'idle' }),
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
vi.mock('@/lib/api', () => ({
  api: { api: { referee: { matches: { $get: (...a: unknown[]) => mockGet(...a) } } } },
}));
const stableT = (key: string, options?: Record<string, unknown>) => (options ? `${key}${JSON.stringify(options)}` : key);
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: stableT }) }));


const inPlay = (bestOf: number, currentSet: number, points: [number, number], startLeft: 'A' | 'B' | null = 'A') => {
  // Alternate set wins so the sets before the current one are level (the current set is the deciding set when it is bestOf).
  const games = Array.from({ length: currentSet - 1 }, (_, i) => (i % 2 === 0 ? { index: i + 1, pointsA: 11, pointsB: 7 } : { index: i + 1, pointsA: 7, pointsB: 11 }));
  return {
    id: 'm1', version: 3, status: 'in_play', stage: 'group', round: 1, queuePosition: 0, divisionName: 'Muži 18-35', groupName: 'Skupina A',
    playerA: { id: 'a', name: 'Jozef Horváth' }, playerB: { id: 'b', name: 'Mária Kováčová' }, refereeName: 'Dušan Hudák', lock: 'own',
    calledAt: null, noShowAt: null, bestOf,
    score: {
      currentSet, pointsA: points[0], pointsB: points[1],
      setsA: games.filter((g) => g.pointsA > g.pointsB).length, setsB: games.filter((g) => g.pointsB > g.pointsA).length,
      lastTapSeq: 5, timeoutEnd: null, games, firstServer: 'A', startLeft, setStartedAt: null, matchStartedAt: null,
    },
  };
};

function renderScoring(m: ReturnType<typeof inPlay>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mockGet.mockResolvedValue({ json: async () => ({ tables: [{ id: 't1', label: '1', status: 'in_play', matches: [m] }], rest: [], serverTime: new Date().toISOString() }) });
  const live = makeLiveClient(client);
  render(
    <QueryClientProvider client={client}>
      <LiveProvider client={live.client}><ScoringScreen matchId="m1" /></LiveProvider>
    </QueryClientProvider>,
  );
}

const panelA = () => screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ });
const popup = () => screen.queryByRole('dialog', { name: 'score.change_ends_title' });
const at = (setNumber: number, bestOf: number, points: [number, number], startLeft: 'A' | 'B' | null = 'A'): EndsScore => ({ startLeft, setNumber, bestOf, points });

beforeEach(() => {
  localStorage.clear();
  mockGet.mockReset();
  // Taps stay pending (the server never answers): the shown score is the server's plus the waiting taps.
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('SCO-015 AC8: when the change-of-ends popup opens', () => {
  it('SCO-015 AC8: only the deciding set of best of 3, 5 and 7 opens it, the first time a player reaches 5', () => {
    for (const bestOf of [3, 5, 7]) {
      expect(reachesChangeOfEnds(at(bestOf, bestOf, [4, 3]), at(bestOf, bestOf, [5, 3]))).toBe(true);
      expect(reachesChangeOfEnds(at(bestOf, bestOf, [4, 4]), at(bestOf, bestOf, [4, 5]))).toBe(true);
      // Every set before the deciding one: 5 points open nothing.
      for (let set = 1; set < bestOf; set += 1) expect(reachesChangeOfEnds(at(set, bestOf, [4, 3]), at(set, bestOf, [5, 3]))).toBe(false);
    }
  });

  it('SCO-015 AC8: past 5 it does not open again; below 5 and back to 5 it does', () => {
    expect(reachesChangeOfEnds(at(3, 3, [5, 3]), at(3, 3, [6, 3]))).toBe(false);
    expect(reachesChangeOfEnds(at(3, 3, [5, 3]), at(3, 3, [5, 4]))).toBe(false);
    expect(pastChangeOfEnds(at(3, 3, [4, 3]))).toBe(false);
    expect(reachesChangeOfEnds(at(3, 3, [4, 3]), at(3, 3, [5, 3]))).toBe(true);
  });

  it('SCO-015 AC8: a first score (an opened or reloaded screen), a new set, and a match with no side open nothing', () => {
    expect(reachesChangeOfEnds(null, at(3, 3, [5, 3]))).toBe(false);
    expect(reachesChangeOfEnds(at(2, 3, [4, 3]), at(3, 3, [5, 0]))).toBe(false);
    expect(reachesChangeOfEnds(at(3, 3, [4, 3], null), at(3, 3, [5, 3], null))).toBe(false);
    expect(reachesChangeOfEnds(at(3, null as unknown as number, [4, 3]), at(3, null as unknown as number, [5, 3]))).toBe(false);
  });
});

describe('SCO-015 AC8: the change-of-ends popup on the scoring screen', () => {
  it('SCO-015 AC8: the 5th point in the deciding set opens it, the panels take no tap, and Rozumiem dismisses it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderScoring(inPlay(5, 5, [4, 2]));
      fireEvent.click(await panelA());
      expect(popup()).not.toBeNull();
      expect(within(popup()!).getByText('score.change_ends_text')).toBeTruthy();
      // While it is open the panels take no tap: the shown points stay at 5.
      const panels = Array.from(document.querySelectorAll<HTMLButtonElement>('.ref-score-player'));
      expect(panels.every((p) => p.disabled)).toBe(true);
      const ok = within(popup()!).getByRole('button', { name: /score.change_ends_ok/ }) as HTMLButtonElement;
      // Focus starts on Rozumiem, never on Späť; the first moment is ignored (the finger that made the 5th point).
      expect(document.activeElement).toBe(ok);
      expect(ok.getAttribute('aria-disabled')).toBe('true');
      fireEvent.click(ok);
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(popup()).not.toBeNull();
      await act(async () => { vi.advanceTimersByTime(700); });
      expect(ok.getAttribute('aria-disabled')).toBe('false');
      fireEvent.click(ok);
      expect(popup()).toBeNull();
      expect((await panelA()).getAttribute('aria-label')).toContain('"points":5');
      // Past 5 the next point opens nothing.
      fireEvent.click(await panelA());
      expect(popup()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('SCO-015 AC8: its Späť takes the point back and closes it; reaching 5 again opens it again', async () => {
    const answer = (body: unknown) => ({ ok: true, status: 200, headers: new Headers(), json: async () => body });
    const state = { currentSet: 3, sets: [1, 1], server: 'A', setFinished: false, matchWon: false, version: 3 };
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(answer({ tap: { seq: 6, points: [2, 5], ...state } }))
      .mockResolvedValueOnce(answer({ undo: { seq: 7, points: [2, 4], reopened: false, ...state } }))
      .mockResolvedValueOnce(answer({ tap: { seq: 8, points: [2, 5], ...state } })));
    renderScoring(inPlay(3, 3, [2, 4]));
    fireEvent.click(await screen.findByRole('button', { name: /panel_label.*Mária Kováčová/ }));
    expect(popup()).not.toBeNull();
    const back = within(popup()!).getByRole('button', { name: /score.undo/ }) as HTMLButtonElement;
    await waitFor(() => expect(back.disabled).toBe(false));
    fireEvent.click(back);
    await waitFor(() => expect(popup()).toBeNull());
    const panelB = await screen.findByRole('button', { name: /panel_label.*Mária Kováčová/ });
    await waitFor(() => expect((panelB as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(panelB);
    expect(popup()).not.toBeNull();
  });

  it('SCO-015 AC8: a screen opened at 5 or more, another set, or a match with no side shows no popup', async () => {
    renderScoring(inPlay(3, 3, [5, 2]));
    await panelA();
    expect(popup()).toBeNull();
    cleanup();
    renderScoring(inPlay(5, 4, [4, 2]));
    fireEvent.click(await panelA());
    expect(popup()).toBeNull();
    cleanup();
    renderScoring(inPlay(3, 3, [4, 2], null));
    fireEvent.click(await panelA());
    expect(popup()).toBeNull();
  });
});
