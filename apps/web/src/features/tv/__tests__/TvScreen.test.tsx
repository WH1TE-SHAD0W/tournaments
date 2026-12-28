// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { liveKeys, type LiveTableEntry } from '@/lib/live';
import { TvScreen, TV_RETRY_MS, TV_TICK_MS } from '../TvScreen';
import { tvBracketZoom } from '../bracket-zoom';
import { fakeLiveClient, okJson, renderTab } from '../../dashboard/__tests__/tab-helpers';
import '@/lib/i18n';

const tablesGet = vi.fn();
const standingsGet = vi.fn();
const tournamentGet = vi.fn();
const bracketGet = vi.fn();
const sponsorsGet = vi.fn();
const progressGet = vi.fn();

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
        bracket: { $get: (...args: unknown[]) => bracketGet(...args) },
        t: {
          ':tournamentId': {
            sponsors: { $get: (...args: unknown[]) => sponsorsGet(...args) },
            progress: { $get: (...args: unknown[]) => progressGet(...args) },
          },
        },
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
        order: 0,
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

/** Standings of several divisions, one group of two each unless `groups` says otherwise. */
function divisionStandings(list: Array<{ id: string; name: string; groups?: number; stage?: string }>) {
  return okJson({
    divisions: list.map((d, order) => ({
      id: d.id,
      name: d.name,
      stage: d.stage ?? 'group_stage',
      order,
      groups: Array.from({ length: d.groups ?? 1 }, (_, i) => ({
        id: `${d.id}-g${i}`,
        name: `Skupina ${String.fromCharCode(65 + i)}`,
        standings: [
          { position: 1, tied: false, playerId: `${d.id}-a`, name: 'Ján Varga', played: 1, won: 1, lost: 0, points: 2, setsFor: 2, setsAgainst: 0, pointsFor: 22, pointsAgainst: 9 },
          { position: 2, tied: false, playerId: `${d.id}-b`, name: 'Martin Tóth', played: 1, won: 0, lost: 1, points: 1, setsFor: 0, setsAgainst: 2, pointsFor: 9, pointsAgainst: 22 },
        ],
        fixtures: [],
      })),
    })),
  });
}

/** `Ženy` (in its playoff in `brackets()`) beside a category still in its groups. */
const WITH_GROUPS = [{ id: 'd9', name: 'Deti' }, { id: 'd1', name: 'Ženy' }];

/** A bracket match of the public route; extra private-looking fields must never reach the screen. */
function bm(id: string, round: number, over: Record<string, unknown> = {}) {
  return {
    id,
    stage: 'playoff',
    round,
    status: 'scheduled',
    called: false,
    playerA: null,
    playerB: null,
    sets: [],
    setsWonA: null,
    setsWonB: null,
    winnerId: null,
    tableLabel: null,
    nextMatchId: null,
    nextSlot: null,
    loserNextMatchId: null,
    loserNextSlot: null,
    ...over,
  };
}

/** Synthetic brackets: `Ženy` with two semi-finals, a final and the third-place match; optionally `Muži 18–35` too. */
function brackets(divisions: Array<'zeny' | 'muzi' | 'groups'> = ['zeny']) {
  const zeny = {
    id: 'd1',
    name: 'Ženy',
    stage: 'playoffs',
    rounds: [
      {
        round: 1,
        matches: [
          bm('s1', 1, {
            playerA: { id: 'p1', name: 'Mária Kováčová', sex: 'F', age: 15 },
            playerB: { id: 'p2', name: 'Zuzana Balážová', birthDate: '2011-03-04' },
            status: 'in_play',
            tableLabel: '3',
            nextMatchId: 'f',
            nextSlot: 'A',
          }),
          bm('s2', 1, { playerA: { id: 'p3', name: 'Lucia Szabová' }, playerB: { id: 'p4', name: 'Eva Horváthová' }, nextMatchId: 'f', nextSlot: 'B' }),
        ],
      },
      { round: 2, matches: [bm('f', 2)] },
    ],
    thirdPlace: bm('t', 2),
  };
  const muzi = {
    id: 'd2',
    name: 'Muži 18–35',
    stage: 'playoffs',
    rounds: [{ round: 1, matches: [bm('m1f', 1, { playerA: { id: 'p5', name: 'Ján Varga' }, playerB: { id: 'p6', name: 'Martin Tóth' } })] }],
    thirdPlace: null,
  };
  const groups = { id: 'd3', name: 'Muži 36–65', stage: 'group_stage', rounds: [], thirdPlace: null };
  const all = { zeny, muzi, groups };
  return okJson({ divisions: divisions.map((d) => all[d]) });
}

beforeEach(() => {
  progressGet
    .mockReset()
    .mockResolvedValue(okJson({ presentPlayers: 70, playingPlayers: 64, playedMatches: 45, totalMatches: 120, playoffsPending: false }));
  bracketGet.mockReset().mockResolvedValue(okJson({ divisions: [] }));
  sponsorsGet.mockReset().mockResolvedValue(okJson({ sponsors: [] }));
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

describe('DSH-007 AC1: TV mode at 1920×1080 with large type and its controls in the footer', () => {
  it('DSH-007 AC1: shows one card per table and nothing a viewer could press or type into but the exit link and the rotation controls', async () => {
    const { container } = renderTab(<TvScreen />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Práve pri stole' })).toBeTruthy();
    const cards = await screen.findAllByRole('article');
    expect(cards.map((c) => c.getAttribute('data-table-id'))).toEqual(['t1', 't2', 't3']);
    expect(within(cards[0]).getByText('STÔL 1')).toBeTruthy();
    expect(within(cards[0]).getByText('NAJLEPŠÍ Z 5')).toBeTruthy();
    expect(within(cards[1]).getByText('Stôl je voľný')).toBeTruthy();
    expect(within(cards[2]).getByText('Stôl je mimo prevádzky')).toBeTruthy();
    expect((await screen.findAllByText(/RALLY — SLOVENSKÝ POHÁR/)).length).toBeGreaterThan(0);
    const pressable = [...container.querySelectorAll('button, a, input, select, textarea, [tabindex], [role="button"], [role="link"]')];
    expect(pressable.filter((el) => !el.closest('footer .tv-controls, .tv-look-toggle'))).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Späť na turnaj' }).getAttribute('href')).toBe('/t/$tournamentId/tables');
  });

  it('DSH-007 AC1: shows a loading line until the tables arrive', async () => {
    tablesGet.mockReturnValue(new Promise(() => undefined));
    renderTab(<TvScreen />);
    expect((await screen.findByRole('status')).textContent).toBe('Načítavame stoly…');
  });

  it('DSH-007 AC1: a failed read shows an error and is asked again by itself, with no retry button', async () => {
    tablesGet.mockResolvedValueOnce({ ok: false, json: async () => ({}) } as unknown as Response);
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'], shouldAdvanceTime: true });
    const { container } = renderTab(<TvScreen />);
    expect((await screen.findByRole('alert')).textContent).toBe('Stoly sa nepodarilo načítať. Skúšame to znova.');
    expect(container.querySelectorAll('button:not(.tv-controls button, .tv-look-toggle)')).toHaveLength(0);
    await waitFor(() => expect(screen.getByText('Mária Kováčová')).toBeTruthy(), { timeout: TV_RETRY_MS * 3 });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('DSH-007 AC1: with no tables yet it says so', async () => {
    tablesGet.mockResolvedValue(okJson({ tables: [] }));
    renderTab(<TvScreen />);
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Zatiaľ nie sú pridané žiadne stoly.'));
  });
});

describe('PLT-012: the TV follows the chosen theme (#1691)', () => {
  afterEach(() => {
    localStorage.removeItem('rally-theme');
  });

  it('PLT-012 AC1: with the light theme chosen on the public pages, the TV shows the light theme', async () => {
    localStorage.setItem('rally-theme', 'light');
    document.documentElement.classList.remove('light', 'dark');
    renderTab(<TvScreen />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Práve pri stole' })).toBeTruthy();
    expect(document.documentElement.classList.contains('light')).toBe(true);
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it('PLT-012 AC1: with no choice stored, the TV shows the dark default', async () => {
    document.documentElement.classList.remove('light', 'dark');
    renderTab(<TvScreen />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Práve pri stole' })).toBeTruthy();
    expect(document.documentElement.classList.contains('dark')).toBe(true);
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
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Ženy — skupiny');
    const table = screen.getByRole('table', { name: 'Tabuľka: Ženy, Skupina A' });
    expect(within(table).getByText('Zuzana Balážová')).toBeTruthy();
    expect(screen.queryByText('Lucia Szabová')).toBeNull();
    await tick(20_000);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Práve pri stole');
    expect(screen.getByText('Lucia Szabová')).toBeTruthy();
  });

  it('DSH-007 AC3, AC4 (#1318): more groups than fit split into pages of whole groups, all shown in the same round with a STRANA pill', async () => {
    // 12 groups of 2: a 162 px card, three to a row, three rows to the 640 px room, so 9 and then 3.
    standingsGet.mockResolvedValue(standings(12));
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let clock = 0;
    renderTab(<TvScreen now={() => clock} />);
    await screen.findByText('Mária Kováčová');
    await waitFor(() => expect(standingsGet).toHaveBeenCalled());
    const at = async (ms: number) => {
      clock = ms;
      await act(async () => {
        vi.advanceTimersByTime(TV_TICK_MS);
      });
    };
    const shown = () => Array.from(document.querySelectorAll('.tv-group-card')).map((card) => card.getAttribute('data-group-id'));
    const pill = () => document.querySelector('.tv-page-pill')?.textContent ?? null;
    const title = () => screen.getByRole('heading', { level: 1 }).textContent;
    await at(125_000);
    expect(title()).toBe('Ženy — skupiny');
    expect(shown()).toEqual(['g0', 'g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'g7', 'g8']);
    expect(pill()).toBe('STRANA 1 / 2');
    await at(145_000);
    expect(title()).toBe('Ženy — skupiny');
    expect(shown()).toEqual(['g9', 'g10', 'g11']);
    expect(pill()).toBe('STRANA 2 / 2');
    // Each group is whole: both of its rows are on the card.
    expect(document.querySelectorAll('.tv-group-card .tv-standings-row')).toHaveLength(6);
    // 2 min + 2 pages × 20 s: the round ends at 160 s, the next starts on the tables and shows both pages again.
    await at(160_000);
    expect(title()).toBe('Práve pri stole');
    expect(pill()).toBeNull();
    await at(160_000 + 125_000);
    expect(shown()).toEqual(['g0', 'g1', 'g2', 'g3', 'g4', 'g5', 'g6', 'g7', 'g8']);
    expect(pill()).toBe('STRANA 1 / 2');
  });

  it('DSH-007 AC3, AC4 (#1318): one page shows no STRANA pill, but its room stays reserved', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let clock = 0;
    renderTab(<TvScreen now={() => clock} />);
    await screen.findByText('Mária Kováčová');
    await waitFor(() => expect(standingsGet).toHaveBeenCalled());
    clock = 125_000;
    await act(async () => {
      vi.advanceTimersByTime(TV_TICK_MS);
    });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Ženy — skupiny');
    expect(document.querySelector('.tv-page-pill')).toBeNull();
    // The hidden slot keeps the pill's room, so the cards' room is the same on every view.
    expect(document.querySelector('.tv-page-pill-slot')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('DSH-007 AC4 (#1318): a page holds one division’s groups, headed with its name, in the divisions screen’s order', async () => {
    const group = (id: string, name: string, player: string) => ({
      id,
      name,
      standings: [{ position: 1, tied: false, playerId: `p-${id}`, name: player, played: 0, won: 0, lost: 0, points: 0, setsFor: 0, setsAgainst: 0, pointsFor: 0, pointsAgainst: 0 }],
      fixtures: [],
    });
    // The answer lists the divisions by name; `order` is the divisions screen's (kids first).
    standingsGet.mockResolvedValue(okJson({
      divisions: [
        { id: 'd-muzi', name: 'Muži 18–35', stage: 'group_stage', order: 1, groups: [group('m1', 'Skupina A', 'Ján Varga'), group('m2', 'Skupina B', 'Martin Tóth')] },
        { id: 'd-deti', name: 'Deti', stage: 'group_stage', order: 0, groups: [group('k1', 'Skupina A', 'Tomáš Hruška')] },
        { id: 'd-zeny', name: 'Ženy', stage: 'group_stage', order: 2, groups: [] },
      ],
    }));
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let clock = 0;
    renderTab(<TvScreen now={() => clock} />);
    await screen.findByText('Mária Kováčová');
    await waitFor(() => expect(standingsGet).toHaveBeenCalled());
    const at = async (ms: number) => {
      clock = ms;
      await act(async () => {
        vi.advanceTimersByTime(TV_TICK_MS);
      });
      return {
        title: screen.getByRole('heading', { level: 1 }).textContent,
        groups: Array.from(document.querySelectorAll('.tv-group-card')).map((card) => card.getAttribute('data-group-id')),
        pill: document.querySelector('.tv-page-pill')?.textContent ?? null,
      };
    };
    expect(await at(125_000)).toEqual({ title: 'Deti — skupiny', groups: ['k1'], pill: 'STRANA 1 / 2' });
    expect(await at(145_000)).toEqual({ title: 'Muži 18–35 — skupiny', groups: ['m1', 'm2'], pill: 'STRANA 2 / 2' });
    // A division with no groups has no page: the round ends after the two pages.
    expect((await at(160_000)).title).toBe('Práve pri stole');
  });

  it('DSH-007 AC4 (#1310, #1318): below the TV layout the page scrolls, every group on the one standings page, grouped per division', async () => {
    standingsGet.mockResolvedValue(standings(12));
    // A narrow screen: the room is measured, but the TV layout's media query does not match.
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }));
    try {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      let clock = 0;
      renderTab(<TvScreen now={() => clock} />);
      await screen.findByText('Mária Kováčová');
      await waitFor(() => expect(standingsGet).toHaveBeenCalled());
      clock = 125_000;
      await act(async () => {
        vi.advanceTimersByTime(TV_TICK_MS);
      });
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Tabuľky skupín');
      expect(document.querySelectorAll('.tv-group-card')).toHaveLength(12);
      // DSH-007 AC4 (#1318): grouped per division, under the division's name, with no page pill.
      expect(screen.getByRole('heading', { level: 2, name: 'Ženy — skupiny' })).toBeTruthy();
      expect(document.querySelector('.tv-page-pill')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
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

describe('DSH-007 AC3: more than 6 tables are split evenly over two alternating pages (#359)', () => {
  /** `count` free tables labelled 1…count; the last one has a queued match whose data carries sex and age. */
  function manyTables(count: number) {
    return okJson({
      tables: Array.from({ length: count }, (_, i) => ({
        id: `t${i + 1}`,
        label: String(i + 1),
        status: 'free',
        seq: 0,
        current: null,
        queue: i === count - 1 ? [{ matchId: 'mq', position: 1, called: false, playerA: 'Ján Varga', playerB: 'Martin Tóth', sex: 'M', age: 17 }] : [],
      })),
    });
  }
  const shown = () => screen.getAllByRole('article').map((c) => c.getAttribute('data-table-id'));

  async function openWith(count: number) {
    tablesGet.mockResolvedValue(manyTables(count));
    standingsGet.mockResolvedValue(okJson({ divisions: [] }));
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let clock = 0;
    const view = renderTab(<TvScreen now={() => clock} />);
    await waitFor(() => expect(screen.getAllByRole('article').length).toBeGreaterThan(0));
    const tick = async (ms: number) => {
      clock += ms;
      await act(async () => {
        vi.advanceTimersByTime(TV_TICK_MS);
      });
    };
    return { ...view, tick };
  }

  it('DSH-007 AC3: 6 tables stay on one page with no page pill, also after 15 s', async () => {
    const { tick } = await openWith(6);
    expect(shown()).toEqual(['t1', 't2', 't3', 't4', 't5', 't6']);
    expect(screen.queryByText(/STRANA/)).toBeNull();
    await tick(15_000);
    expect(shown()).toEqual(['t1', 't2', 't3', 't4', 't5', 't6']);
  });

  it('DSH-007 AC3: 7 tables show 4 then 3, alternating every 15 s on the injected clock', async () => {
    const { tick } = await openWith(7);
    expect(shown()).toEqual(['t1', 't2', 't3', 't4']);
    expect(screen.getByText('STRANA 1 / 2')).toBeTruthy();
    await tick(14_000);
    expect(shown()).toEqual(['t1', 't2', 't3', 't4']);
    await tick(1_000);
    expect(shown()).toEqual(['t5', 't6', 't7']);
    expect(screen.getByText('STRANA 2 / 2')).toBeTruthy();
    await tick(15_000);
    expect(shown()).toEqual(['t1', 't2', 't3', 't4']);
  });

  it('DSH-007 AC3: 10 tables show 5 and 5, and every table is on exactly one page', async () => {
    const { tick } = await openWith(10);
    const first = shown();
    await tick(15_000);
    const second = shown();
    expect(first).toEqual(['t1', 't2', 't3', 't4', 't5']);
    expect(second).toEqual(['t6', 't7', 't8', 't9', 't10']);
  });

  it('DSH-007 AC3: both pages stay live: the screen follows every table, not only the page on screen', async () => {
    const { live } = await openWith(8);
    await waitFor(() => expect(live.watched.at(-1)).toEqual(['t1', 't2', 't3', 't4', 't5', 't6', 't7', 't8']));
  });

  it('DSH-007 AC5: PRV-001: the second page shows full names and no sex or age', async () => {
    const { container, tick } = await openWith(7);
    await tick(15_000);
    expect(container.textContent).toContain('Ján Varga');
    expect(container.textContent ?? '').not.toMatch(/\bM\b|\b17\b|pohlavie|vek\b/i);
  });
});

describe('DSH-007 AC4: the bracket joins the rotation when playoffs exist (#439)', () => {
  async function openWith(bracket: Response, divisions = WITH_GROUPS) {
    standingsGet.mockResolvedValue(divisionStandings(divisions));
    bracketGet.mockResolvedValue(bracket);
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let clock = 0;
    const view = renderTab(<TvScreen now={() => clock} />);
    await screen.findByText('Mária Kováčová');
    await waitFor(() => expect(bracketGet).toHaveBeenCalled());
    await waitFor(() => expect(standingsGet).toHaveBeenCalled());
    const tick = async (ms: number) => {
      clock += ms;
      await act(async () => {
        vi.advanceTimersByTime(TV_TICK_MS);
      });
    };
    const title = () => screen.getByRole('heading', { level: 1 }).textContent;
    return { ...view, tick, title };
  }

  it('DSH-007 AC4: tables for 2 min, standings for 20 s, then the bracket for 40 s, then back to the tables', async () => {
    const { tick, title, container } = await openWith(brackets());
    await tick(119_000);
    expect(title()).toBe('Práve pri stole');
    await tick(1_000);
    expect(title()).toBe('Deti — skupiny');
    await tick(19_000);
    expect(title()).toBe('Deti — skupiny');
    await tick(1_000);
    expect(title()).toBe('Pavúk play-off');
    expect(container.querySelector('.tv-courts')).toBeNull();
    await tick(39_000);
    expect(title()).toBe('Pavúk play-off');
    await tick(1_000);
    expect(title()).toBe('Práve pri stole');
    expect(screen.getAllByRole('article').map((c) => c.getAttribute('data-table-id'))).toEqual(['t1', 't2', 't3']);
    expect(container.querySelector('.tv-bracket')).toBeNull();
  });

  it('DSH-007 AC4: the bracket is the public Playoffs diagram: rounds as columns, connectors, the match in play, the third-place match', async () => {
    const { tick, container } = await openWith(brackets());
    await tick(140_000);
    const section = container.querySelector('.tv-bracket') as HTMLElement;
    expect(section.getAttribute('data-division-id')).toBe('d1');
    const view = within(section);
    expect(view.getByText('Ženy')).toBeTruthy();
    expect(view.getAllByRole('group').map((g) => g.getAttribute('data-round'))).toEqual(['1', '2']);
    expect(section.querySelectorAll('path[data-from][data-to]').length).toBe(2);
    expect(section.querySelector('[data-match-id="s1"]')?.getAttribute('data-live')).toBe('true');
    expect(view.getByText('NAŽIVO')).toBeTruthy();
    expect(view.getByText('Zápas o 3. miesto', { selector: '.bracket-round-name' })).toBeTruthy();
    expect(section.style.zoom).not.toBe('');
  });

  it('DSH-007 AC4: with no division in the playoffs there is no bracket: the tables follow the standings', async () => {
    const { tick, title, container } = await openWith(brackets(['groups']), [{ id: 'd1', name: 'Ženy' }]);
    await tick(140_000);
    expect(title()).toBe('Práve pri stole');
    expect(container.querySelector('.tv-bracket')).toBeNull();
    await tick(120_000);
    expect(title()).toBe('Ženy — skupiny');
  });

  it('DSH-007 AC4: only divisions with playoffs are shown, one per round in turn', async () => {
    const { tick, container } = await openWith(brackets(['groups', 'zeny', 'muzi']));
    const shownDivision = () => container.querySelector('.tv-bracket')?.getAttribute('data-division-id');
    await tick(140_000);
    expect(shownDivision()).toBe('d1');
    await tick(180_000);
    expect(shownDivision()).toBe('d2');
    expect(screen.getByText('Ján Varga')).toBeTruthy();
    await tick(180_000);
    expect(shownDivision()).toBe('d1');
  });

  it('DSH-007 AC4: the bracket is followed live: a bracket refresh reads it again', async () => {
    const { queryClient } = await openWith(brackets());
    const reads = bracketGet.mock.calls.length;
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: liveKeys.bracket() });
    });
    expect(bracketGet.mock.calls.length).toBe(reads + 1);
  });

  it('DSH-007 AC5: PRV-001: the bracket shows full names and never sex or age', async () => {
    const { tick, container } = await openWith(brackets());
    await tick(140_000);
    const section = container.querySelector('.tv-bracket') as HTMLElement;
    expect(section.textContent).toContain('Mária Kováčová');
    expect(section.textContent).toContain('Zuzana Balážová');
    expect(container.textContent ?? '').not.toMatch(/\bF\b|\b15\b|2011|pohlavie|vek\b/i);
  });
});

describe('DSH-007 AC4 (#1503): a category in its playoff shows its bracket and no group tables', () => {
  async function open(divisions: Parameters<typeof divisionStandings>[0], bracket: Response) {
    standingsGet.mockResolvedValue(divisionStandings(divisions));
    bracketGet.mockResolvedValue(bracket);
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let clock = 0;
    const view = renderTab(<TvScreen now={() => clock} />);
    await screen.findByText('Mária Kováčová');
    await waitFor(() => expect(bracketGet).toHaveBeenCalled());
    await waitFor(() => expect(standingsGet).toHaveBeenCalled());
    const tick = async (ms: number) => {
      clock += ms;
      await act(async () => {
        vi.advanceTimersByTime(TV_TICK_MS);
      });
    };
    const title = () => screen.getByRole('heading', { level: 1 }).textContent;
    const pill = () => view.container.querySelector('.tv-page-pill')?.textContent ?? null;
    return { ...view, tick, title, pill };
  }

  it('DSH-007 AC4: only the category still in groups has standings pages, and the pill counts only those', async () => {
    const { tick, title, pill } = await open([{ id: 'd1', name: 'Ženy', groups: 12 }, { id: 'd9', name: 'Deti', groups: 12 }], brackets());
    await tick(120_000);
    expect(title()).toBe('Deti — skupiny');
    expect(pill()).toBe('STRANA 1 / 2');
    await tick(20_000);
    expect(title()).toBe('Deti — skupiny');
    expect(pill()).toBe('STRANA 2 / 2');
    await tick(20_000);
    expect(title()).toBe('Pavúk play-off');
  });

  it('DSH-007 AC4: with every category in its playoff there is no standings page: the bracket follows the tables', async () => {
    const { tick, title, container } = await open([{ id: 'd1', name: 'Ženy', stage: 'playoffs' }], brackets());
    await tick(120_000);
    expect(title()).toBe('Pavúk play-off');
    expect(container.querySelector('.tv-group-card')).toBeNull();
    await tick(39_000);
    expect(title()).toBe('Pavúk play-off');
    await tick(1_000);
    expect(title()).toBe('Práve pri stole');
  });

  it('DSH-007 AC4: a category that completed without a bracket keeps its group tables', async () => {
    const { tick, title } = await open(
      [{ id: 'd3', name: 'Muži 36–65', stage: 'completed' }, { id: 'd1', name: 'Ženy', stage: 'completed' }],
      brackets(['zeny', 'groups']),
    );
    await tick(120_000);
    expect(title()).toBe('Muži 36–65 — skupiny');
    await tick(20_000);
    expect(title()).toBe('Pavúk play-off');
  });

  it('DSH-007 AC4: a bracket confirmed while the TV is on takes its group tables away without a reload or a blank page', async () => {
    const { tick, title, container, queryClient } = await open([{ id: 'd1', name: 'Ženy' }], okJson({ divisions: [] }));
    await tick(120_000);
    expect(title()).toBe('Ženy — skupiny');
    bracketGet.mockResolvedValue(brackets());
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: liveKeys.bracket() });
    });
    await waitFor(() => expect(title()).toBe('Pavúk play-off'));
    expect(container.querySelector('.tv-group-card')).toBeNull();
    expect(container.querySelector('.tv-bracket [data-match-id="s1"]')).not.toBeNull();
  });
});

describe('DSH-007 AC4: the bracket is scaled to fit the TV', () => {
  it('DSH-007 AC4: a small bracket is drawn larger than a big one, within the 0.4–1.6 range', () => {
    const division = (rounds: number) => ({
      id: 'd',
      name: 'Ženy',
      stage: 'playoffs',
      rounds: Array.from({ length: rounds }, (_, r) => ({
        round: r + 1,
        matches: Array.from({ length: 2 ** (rounds - r - 1) }, (_, i) => bm(`r${r}m${i}`, r + 1)),
      })),
      thirdPlace: null,
    });
    const small = tvBracketZoom(division(2) as never);
    const big = tvBracketZoom(division(5) as never);
    expect(small).toBeGreaterThan(big);
    expect(small).toBeLessThanOrEqual(1.6);
    expect(big).toBeGreaterThanOrEqual(0.4);
  });
});

describe('DSH-007 AC6, LIV-006 AC3: with no connection the TV keeps the last data with an offline badge (#360)', () => {
  const failed = { ok: false, json: async () => ({}) } as unknown as Response;
  const down = { connected: false, since: 0, wanted: true };
  const up = { connected: true, since: 1, wanted: true };

  async function openOnline() {
    standingsGet.mockResolvedValue(divisionStandings(WITH_GROUPS));
    bracketGet.mockResolvedValue(brackets());
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let clock = 0;
    const view = renderTab(<TvScreen now={() => clock} />);
    await screen.findByText('Lucia Szabová');
    await waitFor(() => expect(bracketGet).toHaveBeenCalled());
    await waitFor(() => expect(standingsGet).toHaveBeenCalled());
    const tick = async (ms: number) => {
      clock += ms;
      await act(async () => {
        vi.advanceTimersByTime(ms);
      });
    };
    return { ...view, tick };
  }

  it('DSH-007 AC6: online, the header says NAŽIVO and there is no offline badge', async () => {
    await openOnline();
    expect(screen.getByText('NAŽIVO')).toBeTruthy();
    expect(screen.queryByText('BEZ SPOJENIA')).toBeNull();
  });

  it('LIV-006 AC3: DSH-007 AC6: when the connection drops a small offline badge replaces NAŽIVO', async () => {
    const { live, container } = await openOnline();
    act(() => live.setConnection(down));
    const badge = await screen.findByText('BEZ SPOJENIA');
    expect(badge.getAttribute('data-state')).toBe('offline');
    expect(badge.querySelector('.sync-dot')).toBeTruthy();
    expect(screen.queryByText('NAŽIVO')).toBeNull();
    expect(container.querySelectorAll('button:not(.tv-controls button, .tv-look-toggle), [role="button"]')).toHaveLength(0);
    expect([...container.querySelectorAll('a')].map((a) => a.textContent)).toEqual(['Späť na turnaj']);
  });

  it('DSH-007 AC6, AC7: while offline the progress block keeps the last numbers, even when the reads fail', async () => {
    const { live, tick } = await openOnline();
    expect(await screen.findByText('45 / 120 zápasov')).toBeTruthy();
    progressGet.mockResolvedValue(failed);
    const reads = progressGet.mock.calls.length;
    act(() => live.setConnection(down));
    await tick(TV_RETRY_MS);
    await waitFor(() => expect(progressGet.mock.calls.length).toBeGreaterThan(reads));
    expect(screen.getByText('45 / 120 zápasov')).toBeTruthy();
  });

  it('LIV-006 AC3: DSH-007 AC6: while offline the cards keep the last data, even when the 3 s reads fail', async () => {
    const { live, tick } = await openOnline();
    tablesGet.mockResolvedValue(failed);
    standingsGet.mockResolvedValue(failed);
    bracketGet.mockResolvedValue(failed);
    const reads = tablesGet.mock.calls.length;
    act(() => live.setConnection(down));
    await tick(TV_RETRY_MS);
    await waitFor(() => expect(tablesGet.mock.calls.length).toBeGreaterThan(reads));
    await tick(TV_RETRY_MS);
    const card = screen.getAllByRole('article')[0];
    expect(within(card).getByText('Mária Kováčová')).toBeTruthy();
    expect(within(card).getByText('Lucia Szabová')).toBeTruthy();
    expect(within(card).getByText('7')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('BEZ SPOJENIA')).toBeTruthy();
  });

  it('LIV-006 AC3: DSH-007 AC6: the standings and the bracket keep their last data too, with the badge on screen', async () => {
    const { live, tick } = await openOnline();
    tablesGet.mockResolvedValue(failed);
    standingsGet.mockResolvedValue(failed);
    bracketGet.mockResolvedValue(failed);
    act(() => live.setConnection(down));
    await tick(120_000);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Deti — skupiny');
    expect(screen.getByRole('table', { name: 'Tabuľka: Deti, Skupina A' })).toBeTruthy();
    expect(screen.getByText('BEZ SPOJENIA')).toBeTruthy();
    await tick(20_000);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Pavúk play-off');
    expect(within(document.querySelector('.tv-bracket') as HTMLElement).getByText('Eva Horváthová')).toBeTruthy();
    expect(screen.getByText('BEZ SPOJENIA')).toBeTruthy();
  });

  it('LIV-006 AC3: DSH-007 AC6: on reconnect the badge goes, NAŽIVO returns and the data is read again', async () => {
    const { live } = await openOnline();
    act(() => live.setConnection(down));
    await screen.findByText('BEZ SPOJENIA');
    const reads = tablesGet.mock.calls.length;
    tablesGet.mockResolvedValue(tables([9, 5]));
    act(() => live.setConnection(up));
    await waitFor(() => expect(screen.queryByText('BEZ SPOJENIA')).toBeNull());
    expect(screen.getByText('NAŽIVO')).toBeTruthy();
    await waitFor(() => expect(tablesGet.mock.calls.length).toBeGreaterThan(reads));
    await waitFor(() => expect(within(screen.getAllByRole('article')[0]).getByText('9')).toBeTruthy());
  });

  it('DSH-007 AC6: before any live data is wanted there is no offline badge', async () => {
    const live = fakeLiveClient();
    live.setConnection({ connected: false, since: 0, wanted: false });
    renderTab(<TvScreen />, live);
    await screen.findByText('Mária Kováčová');
    expect(screen.queryByText('BEZ SPOJENIA')).toBeNull();
  });

  it('DSH-007 AC5: PRV-001: offline, the kept data shows full names and never sex or age', async () => {
    const { live, container } = await openOnline();
    tablesGet.mockResolvedValue(failed);
    act(() => live.setConnection(down));
    await screen.findByText('BEZ SPOJENIA');
    expect(container.textContent).toContain('Mária Kováčová');
    expect(container.textContent ?? '').not.toMatch(/\bF\b|\b15\b|2011|pohlavie|vek\b/i);
  });
});

describe('SPN-008: the sponsors page ends each round', () => {
  // Synthetic sponsors, in the shape of GET /api/public/t/<id>/sponsors (SPN-004).
  const sponsor = (id: string, name: string, over: Record<string, unknown> = {}) => ({
    id, name, category: 'other', publicText: null, websiteUrl: null, logoUrl: null, cateringItem: null, thankYouText: null, ...over,
  });

  async function openWith(sponsors: unknown[]) {
    sponsorsGet.mockResolvedValue(okJson({ sponsors }));
    window.history.replaceState(null, '', '/t/t1/tv');
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let clock = 0;
    const view = renderTab(<TvScreen now={() => clock} />);
    await screen.findByText('Mária Kováčová');
    await waitFor(() => expect(sponsorsGet).toHaveBeenCalled());
    await waitFor(() => expect(standingsGet).toHaveBeenCalled());
    const tick = async (ms: number, timers = TV_TICK_MS) => {
      clock += ms;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(timers);
      });
    };
    const title = () => screen.getByRole('heading', { level: 1 }).textContent;
    return { ...view, tick, title };
  }
  afterEach(() => window.history.replaceState(null, '', '/'));

  it('SPN-008 AC1, AC2, AC4: after the standings, "Partneri turnaja" for 20 s: by category, with logo and text, no links; then the tables', async () => {
    const { tick, title, container } = await openWith([
      sponsor('m', 'Kováčska dielňa', { category: 'main', logoUrl: '/api/public/t/t1/sponsors/m/logo?v=abc', publicText: 'Kujeme od roku 1990', websiteUrl: 'https://kovacska-dielna.example/' }),
      sponsor('c1', 'Pekáreň Kováč', { category: 'catering' }),
      sponsor('c2', 'Mäsiarstvo Horný', { category: 'catering' }),
    ]);
    await tick(139_000);
    expect(title()).toBe('Ženy — skupiny');
    await tick(1_000);
    expect(title()).toBe('Partneri turnaja');
    const page = within(container.querySelector('.tv-sponsors') as HTMLElement);
    expect(page.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Hlavný partner', 'Partneri občerstvenia']);
    expect(page.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Kováčska dielňaKujeme od roku 1990', 'Pekáreň Kováč', 'Mäsiarstvo Horný']);
    expect(page.getAllByRole('presentation').map((img) => img.getAttribute('src'))).toEqual(['/api/public/t/t1/sponsors/m/logo?v=abc']);
    expect(page.queryByRole('link')).toBeNull();
    await tick(19_000);
    expect(title()).toBe('Partneri turnaja');
    await tick(1_000);
    expect(title()).toBe('Práve pri stole');
  });

  it('SPN-008 AC3: a tournament without sponsors goes from the standings straight to the tables', async () => {
    const { tick, title, container } = await openWith([]);
    await tick(140_000);
    expect(title()).toBe('Práve pri stole');
    expect(container.querySelector('.tv-sponsors')).toBeNull();
    await tick(120_000);
    expect(title()).toBe('Ženy — skupiny');
  });

  it('SPN-008 AC4: the sponsors are read again every minute, and a failed read keeps the last list', async () => {
    const { tick, title } = await openWith([sponsor('o', 'Pekáreň Kováč')]);
    await tick(140_000);
    expect(screen.getByText('Pekáreň Kováč')).toBeTruthy();
    sponsorsGet.mockResolvedValue(okJson({ sponsors: [sponsor('o', 'Pekáreň Nová')] }));
    await tick(0, 60_000);
    await waitFor(() => expect(screen.getByText('Pekáreň Nová')).toBeTruthy());
    const reads = sponsorsGet.mock.calls.length;
    sponsorsGet.mockResolvedValue({ ok: false, json: async () => ({}) });
    await tick(0, 60_000);
    expect(sponsorsGet.mock.calls.length).toBeGreaterThan(reads);
    expect(title()).toBe('Partneri turnaja');
    expect(screen.getByText('Pekáreň Nová')).toBeTruthy();
  });
});

describe('SPN-013: the support page on the TV', () => {
  const SUPPORT = { iban: 'SK3112000000198742637541', recipient: 'Klub Príklad', text: 'Ďakujeme za podporu.' };
  const read = (support: typeof SUPPORT | null) =>
    okJson({ name: 'Rally — Slovenský pohár', date: '2026-12-29', venue: 'Bratislava', support });

  async function open(support: typeof SUPPORT | null) {
    tournamentGet.mockResolvedValue(read(support));
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let clock = 0;
    const view = renderTab(<TvScreen now={() => clock} />);
    await screen.findByText('Mária Kováčová');
    await waitFor(() => expect(standingsGet).toHaveBeenCalled());
    await screen.findByText(/UT 29\. DEC/);
    const tick = async (ms: number, timers = TV_TICK_MS) => {
      clock += ms;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(timers);
      });
    };
    const title = () => screen.getByRole('heading', { level: 1 }).textContent;
    return { ...view, tick, title };
  }

  it('SPN-013 AC1, AC2, SPN-008 AC1: after the sponsors, "Podpor nás" for 20 s with the code, caption, recipient and grouped IBAN; then the tables', async () => {
    sponsorsGet.mockResolvedValue(
      okJson({ sponsors: [{ id: 'o', name: 'Pekáreň Kováč', category: 'other', publicText: null, websiteUrl: null, logoUrl: null, cateringItem: null, thankYouText: null }] }),
    );
    window.history.replaceState(null, '', '/t/t1/tv');
    try {
      const { tick, title, container } = await open(SUPPORT);
      await waitFor(() => expect(sponsorsGet).toHaveBeenCalled());
      await tick(140_000);
      expect(title()).toBe('Partneri turnaja');
      await tick(20_000);
      expect(title()).toBe('Podpor nás');
      const page = container.querySelector('.tv-support') as HTMLElement;
      // In reading order: the text above the code, then the caption, the recipient and the IBAN under it.
      expect([...page.children].map((el) => el.getAttribute('class') ?? el.tagName)).toEqual([
        'tv-support-text', 'svg', 'tv-support-scan', 'tv-support-recipient', 'tv-support-iban',
      ]);
      expect(within(page).getByRole('img', { name: 'QR kód na platbu prevodom' }).getAttribute('width')).toBe('600');
      expect(page.textContent).toContain('Naskenuj v bankovej aplikácii');
      expect(page.textContent).toContain('SK31 1200 0000 1987 4263 7541');
      await tick(19_000);
      expect(title()).toBe('Podpor nás');
      await tick(1_000);
      expect(title()).toBe('Práve pri stole');
    } finally {
      window.history.replaceState(null, '', '/');
    }
  });

  it('SPN-013 AC1, DSH-007 AC4: while support is off the rotation is as before', async () => {
    const { tick, title, container } = await open(null);
    await tick(140_000);
    expect(title()).toBe('Práve pri stole');
    expect(container.querySelector('.tv-support')).toBeNull();
  });

  it('SPN-013 AC1: switching support off reaches the TV with the next read; a failed read keeps the last details', async () => {
    const { tick, title, container } = await open(SUPPORT);
    await tick(140_000);
    expect(title()).toBe('Podpor nás');
    const reads = tournamentGet.mock.calls.length;
    tournamentGet.mockResolvedValue({ ok: false, json: async () => ({}) });
    await tick(0, 60_000);
    expect(tournamentGet.mock.calls.length).toBeGreaterThan(reads);
    expect(title()).toBe('Podpor nás');
    tournamentGet.mockResolvedValue(read(null));
    await tick(0, 60_000);
    await waitFor(() => expect(container.querySelector('.tv-support')).toBeNull());
    expect(title()).not.toBe('Podpor nás');
  });
});

describe('SPN-013: the support page changes no other view', () => {
  it('SPN-013 AC1, AC3, DSH-007 AC4: the taller room of the support page does not repage the standings, so it stays its 20 s', async () => {
    // 14 groups of 2 in 3 columns: 5 rows of 162 px, two standings pages in the usual 700 px room, one in a 900 px room.
    standingsGet.mockResolvedValue(standings(14));
    tournamentGet.mockResolvedValue(
      okJson({ name: 'Rally — Slovenský pohár', date: '2026-12-29', venue: 'Bratislava', support: { iban: 'SK3112000000198742637541', recipient: 'Klub Príklad', text: '' } }),
    );
    const observers: Array<() => void> = [];
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) { observers.push(callback); }
      observe() {}
      disconnect() {}
    });
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} }));
    // jsdom has no layout: the room is taller on the support page, whose title is smaller (tv.css).
    const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return document.querySelector('main.tv-mode')?.getAttribute('data-view') === 'support' ? 900 : 700;
    });
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1720);
    try {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      let clock = 0;
      renderTab(<TvScreen now={() => clock} />);
      await screen.findByText('Mária Kováčová');
      await waitFor(() => expect(standingsGet).toHaveBeenCalled());
      await screen.findByText(/UT 29\. DEC/);
      const at = async (ms: number) => {
        clock = ms;
        await act(async () => {
          vi.advanceTimersByTime(TV_TICK_MS);
        });
        // The browser tells every observer about the room after the view changes.
        await act(async () => observers.forEach((callback) => callback()));
        return screen.getByRole('heading', { level: 1 }).textContent;
      };
      expect(await at(120_000)).toBe('Ženy — skupiny');
      expect(screen.getByText('STRANA 1 / 2')).toBeTruthy();
      expect(await at(160_000)).toBe('Podpor nás');
      expect(await at(161_000)).toBe('Podpor nás');
      expect(await at(179_000)).toBe('Podpor nás');
      expect(await at(180_000)).toBe('Práve pri stole');
      expect(await at(300_000)).toBe('Ženy — skupiny');
      expect(screen.getByText('STRANA 1 / 2')).toBeTruthy();
    } finally {
      height.mockRestore();
      width.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
