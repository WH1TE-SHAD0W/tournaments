// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { liveKeys, type LiveScore, type LiveTableEntry } from '@/lib/live';
import { TvTableCard } from '../TvTableCard';
import { TV_TICK_MS, TvScreen } from '../TvScreen';
import { resetTvClock } from '../tv-clock';
import type { PublicTable, PublicTables } from '../tv-api';
import { okJson, renderTab } from '../../dashboard/__tests__/tab-helpers';
import '@/lib/i18n';
/** DSH-007 item 2 (#1250): the sets won, read from each player's row, as "a : b". */
const setsOf = (root: ParentNode) => Array.from(root.querySelectorAll('.tv-row-sets')).map((s) => s.textContent).join(' : ');


// #409, #1308: every set's points in its own column of the TV card's scoreboard (DSH-007 item 2), and the running set
// time and the match time from the server's stamps on the TV's server-corrected clock (SCO-014 item 2). The per-set
// durations of the former chip strip are gone (#1308). Synthetic names (docs/05-slovak.md).

const tablesGet = vi.fn();
const standingsGet = vi.fn();
const tournamentGet = vi.fn();

/** No router here: the exit link is drawn as a plain anchor; its navigation is checked in TvExit.test.tsx (#1000). */
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ to, className, children }: { to: string; className?: string; children?: ReactNode }) => (
    <a href={to} className={className}>{children}</a>
  ),
}));

vi.mock('@/lib/api', () => ({
  api: {
    api: {
      public: {
        tables: { $get: (...args: unknown[]) => tablesGet(...args) },
        standings: { $get: (...args: unknown[]) => standingsGet(...args) },
        tournament: { $get: (...args: unknown[]) => tournamentGet(...args) },
      },
    },
  },
}));

const T0 = Date.parse('2026-12-29T10:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();
const min = 60_000;

type Current = NonNullable<PublicTable['current']>;

/** Set 1 took 8:12 (11–7), set 2 took 9:05 (9–11); set 3 runs since 10:18:00; the match since 10:00:00. */
const twoSets: Current['games'] = [
  { index: 1, pointsA: 11, pointsB: 7, startedAt: iso(T0), endedAt: iso(T0 + 8 * min + 12_000) },
  { index: 2, pointsA: 9, pointsB: 11, startedAt: iso(T0 + 9 * min), endedAt: iso(T0 + 18 * min + 5_000) },
];

function inPlay(over: Partial<Current> = {}): PublicTable {
  return {
    id: 't1',
    label: '1',
    status: 'in_play',
    seq: 4,
    current: {
      matchId: 'm1',
      status: 'in_play',
      playerA: 'Mária Kováčová',
      playerB: 'Lucia Szabová',
      bestOf: 5,
      sets: [1, 1],
      points: [3, 2],
      setIndex: 2,
      server: 'A',
      timeoutEndsAt: null,
      refereeName: 'Martin Tóth',
      games: twoSets,
      setStartedAt: iso(T0 + 18 * min + 30_000),
      matchStartedAt: iso(T0),
      ...over,
    },
    queue: [],
  };
}

const score = (over: Partial<LiveScore> = {}): LiveScore => ({
  match: 'm1',
  sets: [1, 1],
  points: [3, 2],
  server: 'A',
  setIndex: 2,
  timeoutEndsAt: null,
  ...over,
});

/** DSH-007 item 2 (#1308): each row's points per set column, top row first. */
const columns = () =>
  Array.from(document.querySelectorAll('.tv-player-row')).map((row) =>
    Array.from(row.querySelectorAll('.tv-row-set')).map((c) => c.textContent),
  );
/** Per row, the set numbers whose points are drawn as won (accent). */
const won = () =>
  Array.from(document.querySelectorAll('.tv-player-row')).map((row) =>
    Array.from(row.querySelectorAll('.tv-row-set.tv-row-set-won')).map((c) => c.getAttribute('data-set-index')),
  );
const setTime = () => document.querySelector('.tv-set-time')?.textContent ?? null;
const matchTime = () => document.querySelector('.tv-match-time')?.textContent ?? null;

beforeEach(() => {
  resetTvClock();
  tablesGet.mockReset().mockResolvedValue(okJson({ tables: [inPlay()] }));
  standingsGet.mockReset().mockResolvedValue(okJson({ divisions: [] }));
  tournamentGet.mockReset().mockResolvedValue(
    okJson({ name: 'Rally — Slovenský pohár', date: '2026-12-29', venue: 'Bratislava', divisions: [] }),
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  resetTvClock();
});

describe('DSH-007 AC2 (#1308 AC1–AC3, AC5): one points column per set on the TV card', () => {
  it('DSH-007 AC2 (#1308 AC1): the finished sets in set order, then the set in play last and highlighted', () => {
    render(<TvTableCard table={inPlay()} live={undefined} now={T0 + 20 * min} />);
    expect(columns()).toEqual([
      ['11', '9', '3'],
      ['7', '11', '2'],
    ]);
    expect(Array.from(document.querySelectorAll('.tv-row-set-live')).map((c) => c.getAttribute('data-set-index'))).toEqual(['3', '3']);
    expect(document.querySelector('.tv-head-live')?.textContent).toBe('3');
    expect(setsOf(document)).toBe('1 : 1');
  });

  it('DSH-007 AC2 (#1308 AC3): in a finished set the winner’s points are in the accent; the set in play has no winner', () => {
    render(<TvTableCard table={inPlay()} live={undefined} now={T0 + 20 * min} />);
    expect(won()).toEqual([['1'], ['2']]);
  });

  it('DSH-007 AC2: a best of 5 that ends 3–0 shows three columns', () => {
    const games = [
      { index: 1, pointsA: 11, pointsB: 4, startedAt: null, endedAt: iso(T0 + 5 * min) },
      { index: 2, pointsA: 11, pointsB: 6, startedAt: null, endedAt: iso(T0 + 10 * min) },
    ];
    render(<TvTableCard table={inPlay({ games, sets: [2, 0], setIndex: 2, points: [10, 3] })} live={score({ sets: [3, 0], points: [11, 3], setIndex: 2 })} now={T0 + 15 * min} />);
    expect(columns()).toEqual([
      ['11', '11', '11'],
      ['4', '6', '3'],
    ]);
    expect(won()).toEqual([['1', '2', '3'], []]);
  });

  it('DSH-007 AC2 (#1308 AC5): the set-chip strip and its per-set durations are gone; the footer keeps the set and match times', () => {
    render(<TvTableCard table={inPlay()} live={undefined} now={T0 + 20 * min} />);
    expect(document.querySelector('.tv-set-history')).toBeNull();
    expect(document.body.textContent).not.toContain('08:12');
    expect(document.body.textContent).not.toContain('09:05');
    expect(setTime()).toBe('01:30');
    expect(matchTime()).toBe('20:00');
  });

  it('DSH-007 AC2: before the first set ends there is one column, the set in play, and the times run', () => {
    render(
      <TvTableCard
        table={inPlay({ games: [], sets: [0, 0], setIndex: 0, setStartedAt: iso(T0), matchStartedAt: iso(T0) })}
        live={score({ sets: [0, 0], setIndex: 0 })}
        now={T0 + 65_000}
      />,
    );
    expect(columns()).toEqual([['3'], ['2']]);
    expect(setTime()).toBe('01:05');
    expect(matchTime()).toBe('01:05');
  });
});

describe('DSH-007 AC2, SCO-014 AC2: the running set and match time from the server’s stamps (#409)', () => {
  it('DSH-007 AC2: SCO-014 AC2: the set and match times run with the clock the card is given', () => {
    const table = inPlay();
    const { rerender } = render(<TvTableCard table={table} live={undefined} now={T0 + 20 * min} />);
    expect(setTime()).toBe('01:30');
    expect(matchTime()).toBe('20:00');
    expect(screen.getByText('TRVANIE SETU')).toBeTruthy();
    expect(screen.getByText('TRVANIE ZÁPASU')).toBeTruthy();
    expect(screen.getByText('SET PREBIEHA')).toBeTruthy();
    rerender(<TvTableCard table={table} live={undefined} now={T0 + 61 * min + 1_000} />);
    expect(setTime()).toBe('42:31');
    expect(matchTime()).toBe('1:01:01');
  });

  it('DSH-007 AC2: SCO-014 AC1: a missing set or match stamp shows a dash; no clock shows no running time', () => {
    const { rerender } = render(
      <TvTableCard table={inPlay({ setStartedAt: null, matchStartedAt: null })} live={undefined} now={T0 + 20 * min} />,
    );
    expect(setTime()).toBe('—');
    expect(matchTime()).toBe('—');
    rerender(<TvTableCard table={inPlay()} live={undefined} />);
    expect(setTime()).toBeNull();
    expect(matchTime()).toBeNull();
    expect(screen.getByText('SET PREBIEHA')).toBeTruthy();
    expect(columns()[0]).toHaveLength(3);
  });

  it('DSH-007 AC2: a live score already in the next set shows a dash for the set until the table is read again', () => {
    render(<TvTableCard table={inPlay()} live={score({ sets: [2, 1], points: [0, 0], setIndex: 3 })} now={T0 + 30 * min} />);
    expect(setTime()).toBe('—');
    expect(matchTime()).toBe('30:00');
  });

  it('DSH-007 AC2 (#1308 AC4): a finished match stops both times and keeps only its set columns, none highlighted', () => {
    render(<TvTableCard table={inPlay()} live={score({ sets: [3, 1], points: [11, 4], setIndex: 3 })} now={T0 + 30 * min} />);
    expect(screen.getByText('ZÁPAS UKONČENÝ')).toBeTruthy();
    expect(setTime()).toBeNull();
    expect(matchTime()).toBeNull();
    // Set 3 ended after the last read, so it has no points until the table is read again; set 4 is the live score's.
    expect(columns()).toEqual([
      ['11', '9', '—', '11'],
      ['7', '11', '—', '4'],
    ]);
    expect(document.querySelector('.tv-row-set-live')).toBeNull();
    expect(document.querySelector('.tv-serve-dot')).toBeNull();
  });

  it('PRV-001: the card shows names, scores and times only, never sex or age', () => {
    render(<TvTableCard table={inPlay()} live={undefined} now={T0 + 20 * min} />);
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/pohlavie|vek\b|\bF\b|\bM\b/i);
  });
});

describe('DSH-007 AC2, SCO-014 AC2 on the TV screen: injected clock and live updates (#409)', () => {
  it('DSH-007 AC2: SCO-014 AC2: the times tick on the injected clock in server time (Date header), not a TV clock that is off', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const behind = 5 * min; // the TV's clock runs 5 minutes behind the server's
    let clock = T0 + 20 * min - behind - 500;
    tablesGet.mockResolvedValue({
      ...okJson({ tables: [inPlay()] }),
      headers: new Headers({ date: new Date(T0 + 20 * min).toUTCString() }),
    });
    renderTab(<TvScreen now={() => clock} />);
    await screen.findByText('Mária Kováčová');
    await act(async () => {
      vi.advanceTimersByTime(TV_TICK_MS);
    });
    expect(setTime()).toBe('01:30');
    expect(matchTime()).toBe('20:00');
    clock += 10_000;
    await act(async () => {
      vi.advanceTimersByTime(TV_TICK_MS);
    });
    expect(setTime()).toBe('01:40');
    expect(matchTime()).toBe('20:10');
  });

  it('DSH-007 AC2: a finished set read again after the refresh adds its column and restarts the set time', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let clock = T0 + 20 * min;
    const { queryClient } = renderTab(<TvScreen now={() => clock} />);
    await screen.findByText('Mária Kováčová');
    await waitFor(() => expect(columns()[0]).toHaveLength(3));
    const third = { index: 3, pointsA: 11, pointsB: 5, startedAt: iso(T0 + 18 * min + 30_000), endedAt: iso(T0 + 25 * min) };
    clock = T0 + 26 * min;
    act(() => {
      queryClient.setQueryData<PublicTables>(liveKeys.tables(), {
        tables: [
          inPlay({ games: [...twoSets, third], sets: [2, 1], points: [0, 0], setIndex: 3, setStartedAt: iso(T0 + 25 * min + 30_000) }),
        ],
      });
      queryClient.setQueryData<LiveTableEntry>(liveKeys.table('t1'), { seq: 6, score: score({ sets: [2, 1], points: [0, 0], setIndex: 3 }) });
    });
    await act(async () => {
      vi.advanceTimersByTime(TV_TICK_MS);
    });
    await waitFor(() =>
      expect(columns()).toEqual([
        ['11', '9', '11', '0'],
        ['7', '11', '5', '0'],
      ]),
    );
    expect(setTime()).toBe('00:30');
    expect(matchTime()).toBe('26:00');
    expect(setsOf(document)).toBe('2 : 1');
  });
});
