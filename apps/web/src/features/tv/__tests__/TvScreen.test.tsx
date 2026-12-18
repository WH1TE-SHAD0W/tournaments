// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { liveKeys, type LiveTableEntry } from '@/lib/live';
import { TvScreen, TV_RETRY_MS, TV_TICK_MS } from '../TvScreen';
import { okJson, renderTab } from '../../dashboard/__tests__/tab-helpers';
import '@/lib/i18n';

const tablesGet = vi.fn();
const standingsGet = vi.fn();
const tournamentGet = vi.fn();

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

/** Synthetic tables (names from docs/05-slovak.md). Extra private-looking fields must never reach the screen. */
function tables(points: [number, number] = [7, 5]) {
  return okJson({
    tables: [
      {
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
          points,
          setIndex: 1,
          server: 'A',
          timeoutEndsAt: null,
          sex: 'F',
          age: 15,
          birthDate: '2011-03-04',
        },
        queue: [],
      },
      { id: 't2', label: '2', status: 'free', seq: 0, current: null, queue: [] },
      { id: 't3', label: '3', status: 'out_of_service', seq: 0, current: null, queue: [] },
    ],
  });
}

function standings(groups = 1) {
  return okJson({
    divisions: [
      {
        id: 'd1',
        name: 'Ženy',
        stage: 'group_stage',
        groups: Array.from({ length: groups }, (_, i) => ({
          id: `g${i}`,
          name: `Skupina ${String.fromCharCode(65 + i)}`,
          standings: [
            { position: 1, tied: false, playerId: 'p1', name: 'Mária Kováčová', played: 2, won: 2, lost: 0, points: 4, setsFor: 6, setsAgainst: 1, pointsFor: 70, pointsAgainst: 40 },
            { position: 2, tied: false, playerId: 'p2', name: 'Zuzana Balážová', played: 2, won: 1, lost: 1, points: 3, setsFor: 4, setsAgainst: 3, pointsFor: 60, pointsAgainst: 55 },
          ],
          fixtures: [],
        })),
      },
    ],
  });
}

beforeEach(() => {
  tablesGet.mockReset().mockResolvedValue(tables());
  standingsGet.mockReset().mockResolvedValue(standings());
  tournamentGet.mockReset().mockResolvedValue(
    okJson({ name: 'Rally — Slovenský pohár', date: '2026-12-29', venue: 'Bratislava', divisions: [] }),
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('DSH-007 AC1: TV mode at 1920×1080 with large type and no controls', () => {
  it('DSH-007 AC1: shows one card per table and nothing a viewer could press or type into', async () => {
    const { container } = renderTab(<TvScreen />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Práve pri stole' })).toBeTruthy();
    const cards = await screen.findAllByRole('article');
    expect(cards.map((c) => c.getAttribute('data-table-id'))).toEqual(['t1', 't2', 't3']);
    expect(within(cards[0]).getByText('STÔL 1')).toBeTruthy();
    expect(within(cards[0]).getByText('NAJLEPŠÍ Z 5')).toBeTruthy();
    expect(within(cards[1]).getByText('Stôl je voľný')).toBeTruthy();
    expect(within(cards[2]).getByText('Stôl je mimo prevádzky')).toBeTruthy();
    expect((await screen.findAllByText(/RALLY — SLOVENSKÝ POHÁR/)).length).toBeGreaterThan(0);
    expect(container.querySelectorAll('button, a, input, select, textarea, [tabindex], [role="button"], [role="link"]')).toHaveLength(0);
    expect(screen.queryByText('Späť na turnaj')).toBeNull();
  });

  it('DSH-007 AC1: shows a loading line until the tables arrive', async () => {
    tablesGet.mockReturnValue(new Promise(() => undefined));
    renderTab(<TvScreen />);
    expect((await screen.findByRole('status')).textContent).toBe('Načítavame stoly…');
  });

  it('DSH-007 AC1: a failed read shows an error and is asked again by itself, with no retry button', async () => {
    tablesGet.mockResolvedValueOnce({ ok: false, json: async () => ({}) } as unknown as Response);
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'], shouldAdvanceTime: true });
    renderTab(<TvScreen />);
    expect((await screen.findByRole('alert')).textContent).toBe('Stoly sa nepodarilo načítať. Skúšame to znova.');
    expect(screen.queryByRole('button')).toBeNull();
    await waitFor(() => expect(screen.getByText('Mária Kováčová')).toBeTruthy(), { timeout: TV_RETRY_MS * 3 });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('DSH-007 AC1: with no tables yet it says so', async () => {
    tablesGet.mockResolvedValue(okJson({ tables: [] }));
    renderTab(<TvScreen />);
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Zatiaľ nie sú pridané žiadne stoly.'));
  });
});

describe('DSH-007 AC5: full names, no sound, public fields only', () => {
  it('DSH-007 AC5: shows both players’ full names and no audio or video', async () => {
    const { container } = renderTab(<TvScreen />);
    expect(await screen.findByText('Mária Kováčová')).toBeTruthy();
    expect(screen.getByText('Lucia Szabová')).toBeTruthy();
    expect(container.querySelectorAll('audio, video, iframe')).toHaveLength(0);
  });

  it('PRV-001: no sex or age reaches the TV, even when an answer carries them', async () => {
    const { container } = renderTab(<TvScreen />);
    await screen.findByText('Mária Kováčová');
    const text = container.textContent ?? '';
    expect(text).not.toMatch(/\bF\b|\b15\b|2011|pohlavie|vek/i);
  });
});

describe('DSH-007 live: the points follow the table’s channel', () => {
  it('DSH-007 AC2: a score event on the table moves the points without a new read', async () => {
    const { queryClient, live } = renderTab(<TvScreen />);
    const card = (await screen.findAllByRole('article'))[0];
    await waitFor(() => expect(within(card).getByText('7')).toBeTruthy());
    await waitFor(() => expect(live.watched.at(-1)).toEqual(['t1', 't2', 't3']));
    const reads = tablesGet.mock.calls.length;
    act(() => {
      queryClient.setQueryData<LiveTableEntry>(liveKeys.table('t1'), {
        seq: 4,
        score: { match: 'm1', sets: [1, 0], points: [8, 5], server: 'B', setIndex: 1, timeoutEndsAt: null },
      });
    });
    act(() => {
      queryClient.setQueryData<LiveTableEntry>(liveKeys.table('t1'), {
        seq: 5,
        score: { match: 'm1', sets: [1, 0], points: [9, 5], server: 'B', setIndex: 1, timeoutEndsAt: null },
      });
    });
    await waitFor(() => expect(within(card).getByText('9')).toBeTruthy());
    expect(tablesGet.mock.calls.length).toBe(reads);
  });
});

describe('DSH-007 AC4: the screen rotates on the injected clock', () => {
  it('DSH-007 AC4: after 2 minutes the group standings show for 20 s, then the tables again', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let clock = 1_000_000;
    renderTab(<TvScreen now={() => clock} />);
    await screen.findByText('Mária Kováčová');
    await waitFor(() => expect(standingsGet).toHaveBeenCalled());
    const tick = async (ms: number) => {
      clock += ms;
      await act(async () => {
        vi.advanceTimersByTime(TV_TICK_MS);
      });
    };
    await tick(119_000);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Práve pri stole');
    await tick(1_000);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Tabuľky skupín');
    const table = screen.getByRole('table', { name: 'Tabuľka: Ženy, Skupina A' });
    expect(within(table).getByText('Zuzana Balážová')).toBeTruthy();
    expect(screen.queryByText('Lucia Szabová')).toBeNull();
    await tick(20_000);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Práve pri stole');
    expect(screen.getByText('Lucia Szabová')).toBeTruthy();
  });

  it('DSH-007 AC4: with no locked groups the tables stay on screen', async () => {
    standingsGet.mockResolvedValue(okJson({ divisions: [] }));
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let clock = 0;
    renderTab(<TvScreen now={() => clock} />);
    await screen.findByText('Mária Kováčová');
    await waitFor(() => expect(standingsGet).toHaveBeenCalled());
    clock = 125_000;
    await act(async () => {
      vi.advanceTimersByTime(TV_TICK_MS);
    });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Práve pri stole');
  });
});
