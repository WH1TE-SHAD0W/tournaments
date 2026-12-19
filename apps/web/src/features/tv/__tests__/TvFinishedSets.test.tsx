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


// #409: every finished set's score and duration, the running set time and the match time on the TV card (DSH-007 item 2),
// from the server's stamps on the TV's server-corrected clock (SCO-014 item 2). Synthetic names (docs/05-slovak.md).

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

const chips = () =>
  Array.from(document.querySelectorAll('.tv-set-history .tv-set-chip')).map((chip) => [
    chip.firstChild?.textContent,
    chip.querySelector('.tv-set-chip-time')?.textContent,
  ]);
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

describe('DSH-007 AC2: finished sets with their durations on the TV card (#409)', () => {
  it('DSH-007 AC2: each finished set shows its score and how long it took, in set order, with the sets won', () => {
    render(<TvTableCard table={inPlay()} live={undefined} now={T0 + 20 * min} />);
    expect(chips()).toEqual([
      ['11–7', '08:12'],
      ['9–11', '09:05'],
    ]);
    const first = document.querySelector('[data-set-index="1"]');
    expect(first?.getAttribute('aria-label')).toBe('1. set 11–7, trvanie 08:12');
    expect(setsOf(document)).toBe('1 : 1');
    expect(screen.queryByText('Zatiaľ bez ukončeného setu')).toBeNull();
  });

  it('DSH-007 AC2: SCO-014 AC1: a set without a start stamp shows its score and a dash for its time', () => {
    const games = [{ ...twoSets[0]!, startedAt: null }, twoSets[1]!];
    render(<TvTableCard table={inPlay({ games })} live={undefined} now={T0 + 20 * min} />);
    expect(chips()).toEqual([
      ['11–7', '—'],
      ['9–11', '09:05'],
    ]);
  });

  it('DSH-007 AC2: before the first set ends there are no chips and the prototype’s empty line', () => {
    render(
      <TvTableCard
        table={inPlay({ games: [], sets: [0, 0], setIndex: 0, setStartedAt: iso(T0), matchStartedAt: iso(T0) })}
        live={score({ sets: [0, 0], setIndex: 0 })}
        now={T0 + 65_000}
      />,
    );
    expect(chips()).toEqual([]);
    expect(screen.getByText('Zatiaľ bez ukončeného setu')).toBeTruthy();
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
    expect(chips()).toHaveLength(2);
  });

  it('DSH-007 AC2: a live score already in the next set shows a dash for the set until the table is read again', () => {
    render(<TvTableCard table={inPlay()} live={score({ sets: [2, 1], points: [0, 0], setIndex: 3 })} now={T0 + 30 * min} />);
    expect(setTime()).toBe('—');
    expect(matchTime()).toBe('30:00');
  });

  it('DSH-007 AC2: a finished match stops both times and keeps its finished sets', () => {
    render(<TvTableCard table={inPlay()} live={score({ sets: [3, 1], points: [11, 4], setIndex: 3 })} now={T0 + 30 * min} />);
    expect(screen.getByText('ZÁPAS UKONČENÝ')).toBeTruthy();
    expect(setTime()).toBeNull();
    expect(matchTime()).toBeNull();
    expect(chips()).toHaveLength(2);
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

  it('DSH-007 AC2: a finished set read again after the refresh adds its chip and restarts the set time', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let clock = T0 + 20 * min;
    const { queryClient } = renderTab(<TvScreen now={() => clock} />);
    await screen.findByText('Mária Kováčová');
    await waitFor(() => expect(chips()).toHaveLength(2));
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
      expect(chips()).toEqual([
        ['11–7', '08:12'],
        ['9–11', '09:05'],
        ['11–5', '06:30'],
      ]),
    );
    expect(setTime()).toBe('00:30');
    expect(matchTime()).toBe('26:00');
    expect(setsOf(document)).toBe('2 : 1');
  });
});
