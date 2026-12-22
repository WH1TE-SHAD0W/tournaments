// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StartSheet } from '../StartSheet';
import { ScoringScreen } from '../ScoringScreen';
import { panelOrder } from '../sides';
import { LiveProvider } from '@/lib/live/provider';
import { makeLiveClient } from './live-client';
import type { RefereeMatch } from '../matches-query';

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

const called = {
  id: 'm1', version: 3, status: 'called', stage: 'group', round: 1, queuePosition: 0, divisionName: 'Muži 18-35', groupName: 'Skupina A',
  playerA: { id: 'a', name: 'Jozef Horváth' }, playerB: { id: 'b', name: 'Mária Kováčová' }, refereeName: null, lock: 'none', score: null,
} as unknown as RefereeMatch;

/** The players' names in screen order, left column first. */
const columns = () => Array.from(document.querySelectorAll('.ref-side .ref-side-name')).map((n) => n.textContent);

function renderSheet(onStart = vi.fn(async () => null)) {
  render(<StartSheet match={called} tableLabel="1" onStart={onStart} onClose={vi.fn()} />);
  fireEvent.change(screen.getByLabelText('start.name_label'), { target: { value: 'Dušan Hudák' } });
  return onStart;
}

const inPlay = (startLeft: 'A' | 'B' | null, currentSet: number, games: { index: number; pointsA: number; pointsB: number }[] = [], points: [number, number] = [0, 0]) => ({
  id: 'm1', version: 3, status: 'in_play', stage: 'group', round: 1, queuePosition: 0, divisionName: 'Muži 18-35', groupName: 'Skupina A',
  playerA: { id: 'a', name: 'Jozef Horváth' }, playerB: { id: 'b', name: 'Mária Kováčová' }, refereeName: 'Dušan Hudák', lock: 'own',
  calledAt: null, noShowAt: null, bestOf: 5,
  score: {
    currentSet, pointsA: points[0], pointsB: points[1],
    setsA: games.filter((g) => g.pointsA > g.pointsB).length, setsB: games.filter((g) => g.pointsB > g.pointsA).length,
    lastTapSeq: 5, timeoutEnd: null, games, firstServer: 'A', startLeft, setStartedAt: null, matchStartedAt: null,
  },
});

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

/** The panels' players in screen order (left first), from their accessible names. */
async function panels(): Promise<string[]> {
  await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ });
  return Array.from(document.querySelectorAll('.ref-player-panels .ref-score-player')).map((b) =>
    (b.getAttribute('aria-label') ?? '').includes('Jozef Horváth') ? 'A' : 'B');
}

beforeEach(() => {
  localStorage.clear();
  mockGet.mockReset();
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('SCO-015: the start sheet places the players on their sides', () => {
  it('SCO-015 AC1: the players stand in two columns, the first-listed player (A) on the left at the start', () => {
    renderSheet();
    expect(columns()).toEqual(['Jozef Horváth', 'Mária Kováčová']);
    expect(document.querySelector('.ref-side[data-side="left"] .ref-side-name')?.textContent).toBe('Jozef Horváth');
  });

  it('SCO-015 AC2: the swap button exchanges the columns and the start sends who stood on the left', async () => {
    const onStart = renderSheet();
    const swap = screen.getByRole('button', { name: 'start.swap' });
    fireEvent.click(swap);
    expect(columns()).toEqual(['Mária Kováčová', 'Jozef Horváth']);
    fireEvent.click(screen.getByRole('radio', { name: 'Jozef Horváth' }));
    fireEvent.click(screen.getByText('start.button'));
    await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
    // Only the sides changed: the first server is still the player chosen by name.
    expect(onStart).toHaveBeenCalledWith({ refereeName: 'Dušan Hudák', firstServer: 'A', startLeft: 'B' });
  });

  it('SCO-015 AC2: swapping twice puts the players back and keeps the chosen first server', async () => {
    const onStart = renderSheet();
    fireEvent.click(screen.getByRole('radio', { name: 'Mária Kováčová' }));
    fireEvent.click(screen.getByRole('button', { name: 'start.swap' }));
    fireEvent.click(screen.getByRole('button', { name: 'start.swap' }));
    expect(columns()).toEqual(['Jozef Horváth', 'Mária Kováčová']);
    expect((screen.getByRole('radio', { name: 'Mária Kováčová' }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByText('start.button'));
    await waitFor(() => expect(onStart).toHaveBeenCalledWith({ refereeName: 'Dušan Hudák', firstServer: 'B', startLeft: 'A' }));
  });

  it('SCO-015 AC3: one radio group under PODANIE, nothing filled at first, and the start stays disabled until one is', () => {
    const onStart = renderSheet();
    const group = screen.getByRole('group');
    const radios = within(group).getAllByRole('radio') as HTMLInputElement[];
    expect(radios.map((r) => r.getAttribute('aria-label'))).toEqual(['Jozef Horváth', 'Mária Kováčová']);
    expect(new Set(radios.map((r) => r.name)).size).toBe(1);
    expect(radios.every((r) => !r.checked)).toBe(true);
    expect(within(group).getAllByText('start.serve')).toHaveLength(2);
    const startButton = screen.getByText('start.button') as HTMLButtonElement;
    expect(startButton.disabled).toBe(true);
    fireEvent.click(startButton);
    expect(onStart).not.toHaveBeenCalled();
  });

  it('SCO-015 AC3: tapping a column fills its circle and empties the other', () => {
    renderSheet();
    fireEvent.click(screen.getByText('Mária Kováčová'));
    const a = screen.getByRole('radio', { name: 'Jozef Horváth' }) as HTMLInputElement;
    const b = screen.getByRole('radio', { name: 'Mária Kováčová' }) as HTMLInputElement;
    expect([a.checked, b.checked]).toEqual([false, true]);
    fireEvent.click(a);
    expect([a.checked, b.checked]).toEqual([true, false]);
    expect((screen.getByText('start.button') as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('SCO-015: the scoring screen follows the sides', () => {
  it('SCO-015 AC5: in the first set the left panel is the player who stood on the referee\'s left', async () => {
    renderScoring(inPlay('B', 1));
    expect(await panels()).toEqual(['B', 'A']);
    expect(document.querySelector('.ref-score-player[data-side="left"]')?.getAttribute('aria-label')).toContain('Mária Kováčová');
  });

  it('SCO-015 AC5: after a confirmed set the panels change ends, and again after the next one', async () => {
    renderScoring(inPlay('B', 2, [{ index: 1, pointsA: 11, pointsB: 7 }]));
    expect(await panels()).toEqual(['A', 'B']);
    cleanup();
    renderScoring(inPlay('B', 3, [{ index: 1, pointsA: 11, pointsB: 7 }, { index: 2, pointsA: 6, pointsB: 11 }]));
    expect(await panels()).toEqual(['B', 'A']);
  });

  it('SCO-015 AC5: in the deciding set the panels change ends once a player reaches 5 points, and back below it', async () => {
    const four = [
      { index: 1, pointsA: 11, pointsB: 7 }, { index: 2, pointsA: 6, pointsB: 11 },
      { index: 3, pointsA: 11, pointsB: 9 }, { index: 4, pointsA: 8, pointsB: 11 },
    ];
    renderScoring(inPlay('A', 5, four, [4, 4]));
    expect(await panels()).toEqual(['A', 'B']);
    cleanup();
    renderScoring(inPlay('A', 5, four, [3, 5]));
    expect(await panels()).toEqual(['B', 'A']);
    cleanup();
    // Set 4 of a best of 5 is not the deciding set: 5 points change nothing there.
    renderScoring(inPlay('A', 4, four.slice(0, 3), [5, 2]));
    expect(await panels()).toEqual(['B', 'A']);
  });

  it('SCO-015 AC5: panelOrder changes ends at 5 points in the deciding set only', () => {
    expect(panelOrder('A', 3, { bestOf: 3, points: [4, 2] })).toEqual(['A', 'B']);
    expect(panelOrder('A', 3, { bestOf: 3, points: [5, 2] })).toEqual(['B', 'A']);
    expect(panelOrder('B', 7, { bestOf: 7, points: [1, 5] })).toEqual(['A', 'B']);
    expect(panelOrder('A', 2, { bestOf: 3, points: [5, 2] })).toEqual(['B', 'A']);
    expect(panelOrder(null, 3, { bestOf: 3, points: [6, 2] })).toEqual(['A', 'B']);
  });

  it('SCO-015 AC7: a match with no side saved keeps player A on the left in every set', async () => {
    renderScoring(inPlay(null, 2, [{ index: 1, pointsA: 11, pointsB: 7 }]));
    expect(await panels()).toEqual(['A', 'B']);
  });

  it('SCO-015 AC5, AC7: panelOrder gives the screen order for a set', () => {
    expect([1, 2, 3, 4].map((n) => panelOrder('A', n)[0])).toEqual(['A', 'B', 'A', 'B']);
    expect([1, 2, 3].map((n) => panelOrder('B', n)[0])).toEqual(['B', 'A', 'B']);
    expect([1, 2, 3].map((n) => panelOrder(null, n)[0])).toEqual(['A', 'A', 'A']);
    expect(panelOrder(undefined, 2)).toEqual(['A', 'B']);
  });
});
