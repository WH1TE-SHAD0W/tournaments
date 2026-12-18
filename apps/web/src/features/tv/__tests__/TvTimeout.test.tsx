// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { liveKeys, type LiveScore, type LiveTableEntry } from '@/lib/live';
import { TvTableCard } from '../TvTableCard';
import { TV_TICK_MS, TvScreen } from '../TvScreen';
import { recordServerDate, resetTvClock, timeoutLeftMs, tvClockOffset } from '../tv-clock';
import type { PublicTable } from '../tv-api';
import { okJson, renderTab } from '../../dashboard/__tests__/tab-helpers';
import '@/lib/i18n';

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

/** A synthetic table in play (names from docs/05-slovak.md). */
function inPlay(over: Partial<NonNullable<PublicTable['current']>> = {}): PublicTable {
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
      sets: [1, 0],
      points: [7, 5],
      setIndex: 1,
      server: 'A',
      timeoutEndsAt: null,
      refereeName: null,
      games: [],
      setStartedAt: null,
      matchStartedAt: null,
      ...over,
    },
    queue: [],
  };
}

const score = (over: Partial<LiveScore> = {}): LiveScore => ({
  match: 'm1',
  sets: [1, 0],
  points: [7, 5],
  server: 'A',
  setIndex: 1,
  timeoutEndsAt: null,
  ...over,
});

const countdown = () => screen.queryByRole('timer');
const left = () => countdown()?.querySelector('strong')?.textContent;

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

describe('DSH-007 AC2, SCO-009 AC1: the timeout countdown on the table card (#384)', () => {
  it('DSH-007 AC2: SCO-009 AC1: a running timeout shows a one-minute countdown on the card', () => {
    render(<TvTableCard table={inPlay({ timeoutEndsAt: iso(T0 + 60_000) })} live={undefined} now={T0} />);
    expect(countdown()).toBeTruthy();
    expect(left()).toBe('01:00');
  });

  it('I18N-001 AC1: the countdown reads the glossary’s "oddychový čas", never the English "Time-out" (#1046)', () => {
    render(<TvTableCard table={inPlay({ timeoutEndsAt: iso(T0 + 60_000) })} live={undefined} now={T0} />);
    expect(countdown()?.querySelector('span')?.textContent).toBe('ODDYCHOVÝ ČAS');
    expect(countdown()?.getAttribute('aria-label')).toBe('Oddychový čas, zostáva 01:00');
    expect(countdown()?.textContent).not.toMatch(/time-?out/i);
    expect(countdown()?.getAttribute('aria-label')).not.toMatch(/time-?out/i);
  });

  it('DSH-007 AC2: SCO-009 AC1: the countdown counts down with the clock it is given and is gone once it ends', () => {
    const table = inPlay({ timeoutEndsAt: iso(T0 + 60_000) });
    const { rerender } = render(<TvTableCard table={table} live={undefined} now={T0 + 1_500} />);
    expect(left()).toBe('00:59');
    rerender(<TvTableCard table={table} live={undefined} now={T0 + 59_001} />);
    expect(left()).toBe('00:01');
    rerender(<TvTableCard table={table} live={undefined} now={T0 + 60_000} />);
    expect(countdown()).toBeNull();
  });

  it('DSH-007 AC2: SCO-009 AC1: no timeout, an ended one or no clock shows no countdown', () => {
    const { rerender } = render(<TvTableCard table={inPlay()} live={undefined} now={T0} />);
    expect(countdown()).toBeNull();
    rerender(<TvTableCard table={inPlay({ timeoutEndsAt: iso(T0 - 1) })} live={undefined} now={T0} />);
    expect(countdown()).toBeNull();
    rerender(<TvTableCard table={inPlay({ timeoutEndsAt: iso(T0 + 30_000) })} live={undefined} />);
    expect(countdown()).toBeNull();
    expect(timeoutLeftMs('not a date', T0)).toBeNull();
  });

  it('DSH-007 AC2: SCO-009 AC1: the live score’s timeout wins over the read, and a cancelled one is gone', () => {
    const table = inPlay();
    const { rerender } = render(
      <TvTableCard table={table} live={score({ timeoutEndsAt: iso(T0 + 45_000) })} now={T0} />,
    );
    expect(left()).toBe('00:45');
    rerender(<TvTableCard table={table} live={score({ timeoutEndsAt: null })} now={T0 + 5_000} />);
    expect(countdown()).toBeNull();
  });

  it('DSH-007 AC2: SCO-009 AC1: a finished match shows no countdown', () => {
    render(<TvTableCard table={inPlay({ sets: [3, 1], timeoutEndsAt: iso(T0 + 30_000) })} live={undefined} now={T0} />);
    expect(countdown()).toBeNull();
  });
});

describe('DSH-007 AC2, SCO-009 AC1: the countdown on the TV screen ticks on the injected clock in server time', () => {
  it('DSH-007 AC2: SCO-009 AC1: a live timeout starts the countdown, which ticks with the injected clock and ends', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let clock = T0;
    const { queryClient } = renderTab(<TvScreen now={() => clock} />);
    await screen.findByText('Mária Kováčová');
    expect(countdown()).toBeNull();
    const reads = tablesGet.mock.calls.length;
    act(() => {
      queryClient.setQueryData<LiveTableEntry>(liveKeys.table('t1'), {
        seq: 5,
        score: score({ timeoutEndsAt: iso(T0 + 60_000) }),
      });
    });
    await waitFor(() => expect(left()).toBe('01:00'));
    const tick = async (ms: number) => {
      clock += ms;
      await act(async () => {
        vi.advanceTimersByTime(TV_TICK_MS);
      });
    };
    await tick(1_000);
    expect(left()).toBe('00:59');
    await tick(30_000);
    expect(left()).toBe('00:29');
    await tick(29_000);
    expect(countdown()).toBeNull();
    expect(tablesGet.mock.calls.length).toBe(reads);
  });

  it('DSH-007 AC2: SCO-009 AC1: the countdown follows the server’s clock (Date header), not a TV clock that is off', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    // The TV's clock runs 5 minutes behind the server's.
    const behind = 5 * 60_000;
    const clock = T0 - behind;
    tablesGet.mockResolvedValue({
      ...okJson({ tables: [inPlay({ timeoutEndsAt: iso(T0 + 40_000) })] }),
      headers: new Headers({ date: new Date(T0).toUTCString() }),
    });
    renderTab(<TvScreen now={() => clock} />);
    await screen.findByText('Mária Kováčová');
    await act(async () => {
      vi.advanceTimersByTime(TV_TICK_MS);
    });
    expect(tvClockOffset()).toBe(behind + 500);
    expect(left()).toBe('00:40');
  });

  it('SCO-009 AC1: a missing or broken Date header leaves the offset as it was', () => {
    recordServerDate(null, T0, T0);
    recordServerDate('nonsense', T0, T0);
    expect(tvClockOffset()).toBe(0);
    recordServerDate(new Date(T0).toUTCString(), T0 - 1_000, T0 - 1_000);
    expect(tvClockOffset()).toBe(1_500);
  });
});
