// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { liveKeys } from '@/lib/live';
import { MatchesTab } from '../MatchesTab';
import { entryNeedsReload } from '../usePublicLive';
import { fixture, okJson, renderTab } from './tab-helpers';
import '@/lib/i18n';

const tournamentGet = vi.fn();
const matchesGet = vi.fn();
const tablesGet = vi.fn();

vi.mock('@/lib/api', () => ({
  api: {
    api: {
      public: {
        tournament: { $get: (...args: unknown[]) => tournamentGet(...args) },
        matches: { $get: (...args: unknown[]) => matchesGet(...args) },
        tables: { $get: (...args: unknown[]) => tablesGet(...args) },
      },
    },
  },
}));

function match(over: Record<string, unknown> = {}) {
  return { ...fixture(over), divisionId: 'd1', divisionName: 'Muži 18–35', groupName: 'Skupina A', ...over };
}

function page(matches: unknown[], total = matches.length, offset = 0) {
  return okJson({ matches, total, limit: 50, offset });
}

const lastQuery = () => (matchesGet.mock.calls.at(-1)?.[0] as { query: Record<string, string> }).query;

beforeEach(() => {
  tournamentGet.mockReset().mockResolvedValue(
    okJson({
      name: 'Rally',
      date: '2026-12-29',
      venue: 'Bratislava',
      divisions: [
        { id: 'd3', name: 'Deti', stage: 'group_stage' },
        { id: 'd2', name: 'Ženy', stage: 'group_stage' },
        { id: 'd1', name: 'SSTZ · Deti', stage: 'group_stage' },
      ],
    }),
  );
  matchesGet.mockReset().mockResolvedValue(page([match()]));
  tablesGet.mockReset().mockResolvedValue(okJson({ tables: [{ id: 't1' }, { id: 't2' }] }));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('DSH-003 AC1: a list of matches filterable by now playing, upcoming, finished and division', () => {
  it('DSH-003 AC1: shows each match with full names, division, group, round and table', async () => {
    matchesGet.mockResolvedValue(page([match({ tableLabel: '3', status: 'called' })]));
    renderTab(<MatchesTab />);
    const row = await screen.findByText('Mária Kováčová');
    const item = row.closest('.match-row') as HTMLElement;
    expect(within(item).getByText('Peter Novák')).toBeTruthy();
    expect(within(item).getByText('Muži 18–35 · Skupina A')).toBeTruthy();
    expect(within(item).getByText('1. kolo')).toBeTruthy();
    expect(within(item).getByText('STÔL 3')).toBeTruthy();
    expect(within(item).getByText('VYHLÁSENÝ')).toBeTruthy();
    expect(screen.getByText('1 ZÁPAS')).toBeTruthy();
  });

  it('DSH-003 AC1: the unfiltered list is asked first, then each status chip asks the server with its filter', async () => {
    renderTab(<MatchesTab />);
    await screen.findByText('Mária Kováčová');
    expect(lastQuery()).toEqual({ limit: '50', offset: '0' });
    for (const [label, filter] of [
      ['Práve sa hrá', 'playing'],
      ['Nasleduje', 'upcoming'],
      ['Odohrané', 'finished'],
    ] as const) {
      fireEvent.click(screen.getByRole('button', { name: label }));
      await waitFor(() => expect(lastQuery().filter).toBe(filter));
      expect(screen.getByRole('button', { name: label }).getAttribute('aria-pressed')).toBe('true');
    }
    fireEvent.click(screen.getByRole('button', { name: 'Všetky' }));
    await waitFor(() => expect(lastQuery().filter).toBeUndefined());
  });

  it('DSH-003 AC1: the division select lists the divisions in the server\'s order (DIV-015 AC8) and filters by division id', async () => {
    renderTab(<MatchesTab />);
    await screen.findByText('Mária Kováčová');
    const select = screen.getByLabelText('Filtrovať kategóriu') as HTMLSelectElement;
    await waitFor(() => expect(select.options.length).toBe(4));
    expect([...select.options].map((o) => o.textContent)).toEqual(['Všetky kategórie', 'Deti', 'Ženy', 'SSTZ · Deti']);
    fireEvent.change(select, { target: { value: 'd2' } });
    await waitFor(() => expect(lastQuery().divisionId).toBe('d2'));
  });

  it('DSH-003 AC1: a finished match shows its set points and its winner', async () => {
    matchesGet.mockResolvedValue(
      page([
        match({
          status: 'completed',
          sets: [{ pointsA: 11, pointsB: 7 }, { pointsA: 9, pointsB: 11 }, { pointsA: 11, pointsB: 5 }],
          setsWonA: 2,
          setsWonB: 1,
          winnerId: 'p1',
        }),
      ]),
    );
    renderTab(<MatchesTab />);
    const winner = await screen.findByText('Mária Kováčová');
    expect(winner.className).toContain('match-winner');
    expect(screen.getByText('Peter Novák').className).not.toContain('match-winner');
    expect(screen.getByText('KONEČNÝ VÝSLEDOK')).toBeTruthy();
    const row = winner.closest('.match-row') as HTMLElement;
    expect([...row.querySelectorAll('.match-game-scores b')].map((b) => b.textContent)).toEqual(['11', '9', '11', '7', '11', '5']);
  });

  it('DSH-003 AC1: more matches than one page load with the more button', async () => {
    matchesGet.mockResolvedValueOnce(page([match({ id: 'm1' })], 2)).mockResolvedValueOnce(
      page([match({ id: 'm2', playerA: { id: 'p3', name: 'Lucia Szabová' } })], 2, 1),
    );
    renderTab(<MatchesTab />);
    await screen.findByText('Mária Kováčová');
    expect(screen.getByText('2 ZÁPASY')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Zobraziť ďalšie zápasy' }));
    await screen.findByText('Lucia Szabová');
    expect(lastQuery().offset).toBe('1');
    expect(screen.queryByRole('button', { name: 'Zobraziť ďalšie zápasy' })).toBeNull();
  });
});

describe('DSH-003 AC2: search by player name ignores diacritics and case', () => {
  it('DSH-003 AC2: the typed text goes to the server search as typed, once typing pauses', async () => {
    matchesGet.mockImplementation(async (args: { query: Record<string, string> }) =>
      args.query.q ? page([match({ id: 'm9' })]) : page([match(), match({ id: 'm2' })]),
    );
    renderTab(<MatchesTab />);
    await screen.findAllByText('Mária Kováčová');
    fireEvent.change(screen.getByLabelText('Hľadať hráča'), { target: { value: '  Kovac ' } });
    // the server's search is accent-insensitive (I18N-006, #187): "Kovac" is sent unchanged and finds "Kováčová"
    await waitFor(() => expect(lastQuery().q).toBe('Kovac'), { timeout: 2000 });
    await waitFor(() => expect(screen.getAllByText('Mária Kováčová')).toHaveLength(1));
    expect(screen.getByText('1 ZÁPAS')).toBeTruthy();
  });

  it('DSH-003 AC2: a search with no match says so, and is not the same as a failed load', async () => {
    renderTab(<MatchesTab />);
    await screen.findByText('Mária Kováčová');
    matchesGet.mockResolvedValue(page([]));
    fireEvent.change(screen.getByLabelText('Hľadať hráča'), { target: { value: 'Zzz' } });
    await screen.findByText('Filtru ani hľadaniu nezodpovedá žiadny zápas.', undefined, { timeout: 2000 });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('DSH-003: loading, empty, error', () => {
  it('DSH-003 AC1: while the list loads it says so', async () => {
    matchesGet.mockReturnValue(new Promise(() => undefined));
    renderTab(<MatchesTab />);
    expect(screen.getByRole('status').textContent).toBe('Načítavame zápasy…');
  });

  it('DSH-003 AC1: no matches at all shows the empty state', async () => {
    matchesGet.mockResolvedValue(page([]));
    renderTab(<MatchesTab />);
    expect(await screen.findByText('Žiadne zápasy')).toBeTruthy();
    expect(screen.getByText('Zápasy sa objavia po vytvorení skupín.')).toBeTruthy();
  });

  it('DSH-003 AC1: a failed load is an error with a retry, never an empty list', async () => {
    matchesGet.mockRejectedValueOnce(new Error('down'));
    renderTab(<MatchesTab />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Zápasy sa nepodarilo načítať.');
    expect(screen.queryByText('Žiadne zápasy')).toBeNull();
    fireEvent.click(within(alert).getByRole('button', { name: 'Skúsiť znova' }));
    expect(await screen.findByText('Mária Kováčová')).toBeTruthy();
  });

  it('DSH-003 AC1: a failed load after a filter change is an error, not the previous list', async () => {
    renderTab(<MatchesTab />);
    await screen.findByText('Mária Kováčová');
    matchesGet.mockRejectedValue(new Error('down'));
    fireEvent.click(screen.getByRole('button', { name: 'Odohrané' }));
    await screen.findByRole('alert');
    expect(screen.queryByText('Mária Kováčová')).toBeNull();
  });
});

describe('DSH-001 AC2: the Matches tab updates live', () => {
  it('DSH-001 AC2: every table is followed, and a score tap moves the points of the match in play without a new read', async () => {
    matchesGet.mockResolvedValue(page([match({ status: 'in_play', sets: [{ pointsA: 11, pointsB: 8 }], tableLabel: '1' })]));
    const { queryClient, live } = renderTab(<MatchesTab />);
    await screen.findByText('Mária Kováčová');
    await waitFor(() => expect(live.watched.at(-1)).toEqual(['t1', 't2']));
    const reads = matchesGet.mock.calls.length;
    const score = (seq: number, points: [number, number]) => ({
      seq,
      score: { match: 'm1', sets: [1, 0] as [number, number], points, server: 'A' as const, setIndex: 1, timeoutEndsAt: null },
    });
    act(() => queryClient.setQueryData(liveKeys.table('t1'), score(5, [3, 2])));
    const row = screen.getByText('Mária Kováčová').closest('.match-row') as HTMLElement;
    await waitFor(() => expect(row.querySelector('.current-game')?.textContent).toBe('3'));
    expect(screen.getByText('PRÁVE SA HRÁ')).toBeTruthy();
    expect(screen.getByText('SET 2')).toBeTruthy();
    act(() => queryClient.setQueryData(liveKeys.table('t1'), score(6, [4, 2])));
    await waitFor(() => expect(row.querySelector('.current-game')?.textContent).toBe('4'));
    await new Promise((r) => setTimeout(r, 1100));
    expect(matchesGet.mock.calls.length).toBe(reads);
  });

  it('DSH-001 AC2: a change beyond the points (a refresh, a gap) reads the list again', async () => {
    const { queryClient, live } = renderTab(<MatchesTab />);
    await screen.findByText('Mária Kováčová');
    await waitFor(() => expect(live.watched.at(-1)).toEqual(['t1', 't2']));
    act(() => queryClient.setQueryData(liveKeys.table('t2'), { seq: 1, score: null }));
    // the first entry of a table (its snapshot) is only remembered; the screen sees it before the next event
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    const reads = matchesGet.mock.calls.length;
    matchesGet.mockResolvedValue(page([match({ status: 'in_play' })]));
    act(() => queryClient.setQueryData(liveKeys.table('t2'), { seq: 2, score: null }));
    await waitFor(() => expect(matchesGet.mock.calls.length).toBe(reads + 1), { timeout: 2000 });
    expect(await screen.findByText('PRÁVE SA HRÁ')).toBeTruthy();
  });

  it('DSH-001 AC2: while the socket is down the list is read every 3 s (LIV-006)', async () => {
    const { live } = renderTab(<MatchesTab />);
    await screen.findByText('Mária Kováčová');
    vi.useFakeTimers();
    const reads = matchesGet.mock.calls.length;
    act(() => live.setConnection({ connected: false, since: 1, wanted: true }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_100);
    });
    expect(matchesGet.mock.calls.length).toBeGreaterThan(reads);
  });

  it('DSH-001 AC2: which live changes need a new read', () => {
    const s = (match: string, sets: [number, number], points: [number, number]) => ({
      match, sets, points, server: 'A' as const, setIndex: sets[0] + sets[1], timeoutEndsAt: null,
    });
    expect(entryNeedsReload(undefined, { seq: 1, score: null })).toBe(false);
    expect(entryNeedsReload({ seq: 1, score: s('m', [0, 0], [1, 0]) }, { seq: 2, score: s('m', [0, 0], [2, 0]) })).toBe(false);
    expect(entryNeedsReload({ seq: 1, score: s('m', [0, 0], [10, 0]) }, { seq: 2, score: s('m', [1, 0], [0, 0]) })).toBe(true);
    expect(entryNeedsReload({ seq: 1, score: s('m', [0, 0], [1, 0]) }, { seq: 3, score: s('m', [0, 0], [2, 0]) })).toBe(true);
    expect(entryNeedsReload({ seq: 1, score: s('m', [0, 0], [1, 0]) }, { seq: 2, score: s('m', [0, 0], [1, 0]) })).toBe(true);
    expect(entryNeedsReload({ seq: 1, score: s('m', [0, 0], [1, 0]) }, { seq: 2, score: s('n', [0, 0], [1, 0]) })).toBe(true);
    expect(entryNeedsReload({ seq: 2, score: null }, { seq: 2, score: null })).toBe(false);
  });
});

describe('DSH-001 AC3 / PRV-001: the Matches tab shows names and never age or sex', () => {
  it('DSH-001 AC3: fields the public list must not carry never reach the screen', async () => {
    matchesGet.mockResolvedValue(
      page([
        match({
          playerA: { id: 'p1', name: 'Mária Kováčová', age: 14, sex: 'F', birthYear: 2012 },
          playerB: { id: 'p2', name: 'Peter Novák', age: 41, sex: 'M' },
        }),
      ]),
    );
    const { container } = renderTab(<MatchesTab />);
    await screen.findByText('Mária Kováčová');
    // division names ("Ženy", "Muži 18–35") are public; the players' own age, birth year and sex are not
    const rows = container.querySelector('.matches-view')?.textContent ?? '';
    expect(rows).toContain('Mária Kováčová');
    expect(rows).not.toMatch(/\b14\b|\b41\b|2012|\bF\b|\bM\b|vek|pohlavie|rokov/i);
  });
});
