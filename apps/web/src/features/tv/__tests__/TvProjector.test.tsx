// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { liveKeys, type LiveTableEntry } from '@/lib/live';
import { fakeLiveClient, okJson, renderTab } from '../../dashboard/__tests__/tab-helpers';
import { ProjectorTableCard } from '../ProjectorTableCard';
import { TvFit } from '../TvFit';
import { TvScreen } from '../TvScreen';
import { TV_CONTROLS_MS } from '../useTvAwake';
import { TV_PROJECTOR_STANDINGS, tvStandingsPages } from '../rotation';
import type { PublicTable } from '../tv-api';
import { readTvLook, readTvPrefs, tvLookKey, writeTvLook, writeTvPrefs } from '../tv-prefs';
import { largestFit } from '../useFitText';
import '@/lib/i18n';

// DSH-007 AC18 (#1698): the projector mode and the toggle in the top panel.

const reads = vi.hoisted(() => ({ tables: vi.fn(), standings: vi.fn(), tournament: vi.fn(), bracket: vi.fn(), sponsors: vi.fn(), progress: vi.fn() }));

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ to, className, children }: { to: string; className?: string; children?: ReactNode }) => <a href={to} className={className}>{children}</a>,
}));
vi.mock('@/lib/api', () => ({
  api: {
    api: {
      public: {
        tables: { $get: reads.tables },
        standings: { $get: reads.standings },
        tournament: { $get: reads.tournament },
        bracket: { $get: reads.bracket },
        t: { ':tournamentId': { sponsors: { $get: reads.sponsors }, progress: { $get: reads.progress } } },
      },
    },
  },
}));

const T0 = Date.parse('2026-12-29T10:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();

/** Synthetic tables (docs/05-slovak.md). The private-looking fields must never reach the screen. */
function current(over: Record<string, unknown> = {}) {
  return {
    matchId: 'm1',
    status: 'in_play',
    playerA: 'Mária Kováčová',
    playerB: 'Lucia Szabová',
    bestOf: 5,
    sets: [1, 1],
    points: [7, 5],
    setIndex: 2,
    server: 'A',
    startLeft: 'A',
    timeoutEndsAt: null,
    timeoutPlayer: null,
    games: [{ index: 1, pointsA: 11, pointsB: 8 }, { index: 2, pointsA: 4, pointsB: 11 }],
    setStartedAt: iso(T0 - 65_000),
    matchStartedAt: iso(T0 - 600_000),
    refereeName: 'Dušan Hudák',
    stage: { kind: 'group', groupId: 'g1', groupName: 'Skupina B' },
    sex: 'F',
    age: 15,
    ...over,
  };
}
const queued = (id: string, position: number, called = false) => ({
  matchId: id, position, called, playerA: `Ján Varga ${id}`, playerB: 'Martin Tóth', stage: { kind: 'playoff', round: 'quarter', number: 1 },
});
const table = (over: Record<string, unknown> = {}) =>
  ({ id: 't1', label: '1', status: 'in_play', seq: 4, current: current(), queue: [queued('q1', 0), queued('q2', 1), queued('q3', 2)], ...over }) as unknown as PublicTable;
const card = (over: Record<string, unknown> = {}, props: { now?: number } = {}) => {
  const { container } = render(<ProjectorTableCard table={table(over)} live={undefined} now={props.now ?? T0} density={4} />);
  return container.querySelector<HTMLElement>('.tv-wall-card')!;
};
const texts = (root: ParentNode, selector: string) => [...root.querySelectorAll(selector)].map((el) => el.textContent);

const row = (playerId: string, name: string) => ({
  position: 1, tied: false, playerId, name, played: 2, won: 2, lost: 0, points: 4, setsFor: 6, setsAgainst: 1, pointsFor: 0, pointsAgainst: 0,
});
const match = (id: string) => ({
  id, stage: 'playoff', round: 1, status: 'scheduled', called: false, playerA: { id: 'p5', name: 'Ján Varga' }, playerB: { id: 'p6', name: 'Martin Tóth' },
  sets: [], setsWonA: null, setsWonB: null, winnerId: null, tableLabel: null, nextMatchId: null, nextSlot: null, loserNextMatchId: null, loserNextSlot: null,
});

beforeEach(() => {
  window.history.replaceState(null, '', '/t/t1/tv');
  window.localStorage.clear();
  reads.tables.mockReset().mockResolvedValue(okJson({ tables: [table(), table({ id: 't2', label: '2', status: 'free', current: null, queue: [] })] }));
  reads.standings.mockReset().mockResolvedValue(
    okJson({ divisions: [{ id: 'd1', name: 'Ženy', stage: 'group_stage', order: 0, groups: [{ id: 'g1', name: 'Skupina A', standings: [row('p1', 'Zuzana Balážová')], fixtures: [] }] }] }),
  );
  reads.bracket.mockReset().mockResolvedValue(
    okJson({ divisions: [{ id: 'd2', name: 'Muži 18–35', stage: 'playoffs', rounds: [{ round: 1, matches: [match('f')] }], thirdPlace: null }] }),
  );
  reads.sponsors.mockReset().mockResolvedValue(okJson({
    sponsors: [{ id: 'o', name: 'Pekáreň Kováč', category: 'other', publicText: null, websiteUrl: null, logoUrl: null, cateringItem: null, thankYouText: null }],
  }));
  reads.tournament.mockReset().mockResolvedValue(okJson({ name: 'Rally — Slovenský pohár', date: '2026-12-29', venue: 'Bratislava', support: null }));
  reads.progress.mockReset().mockResolvedValue(okJson({ presentPlayers: 70, playingPlayers: 64, playedMatches: 45, totalMatches: 120, playoffsPending: false }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.history.replaceState(null, '', '/');
});

const main = () => document.querySelector('main')!;
const toggle = () => document.querySelector<HTMLButtonElement>('.tv-look-toggle')!;
const isProjector = () => main().classList.contains('tv-projector');
const title = () => screen.getByRole('heading', { level: 1 }).textContent;
const openStep = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }));

describe('DSH-007 AC18: the toggle in the top panel', () => {
  it("DSH-007 AC18: a TV opens in today's look; the toggle in the header switches to the projector mode and back", async () => {
    renderTab(<TvScreen />);
    await screen.findByText('STÔL 1');
    expect(isProjector()).toBe(false);
    expect(toggle().closest('header')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Režim pre projektor' }));
    expect(isProjector()).toBe(true);
    expect(document.querySelectorAll('.tv-wall-card')).toHaveLength(2);
    expect(document.querySelectorAll('.tv-court-card')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Bežný vzhľad' }));
    expect(isProjector()).toBe(false);
    expect(document.querySelectorAll('.tv-court-card')).toHaveLength(2);
  });

  it('DSH-007 AC18: the toggle keeps the keyboard focus when the look changes', async () => {
    renderTab(<TvScreen />);
    await screen.findByText('STÔL 1');
    const button = toggle();
    button.focus();
    fireEvent.click(button);
    expect(isProjector()).toBe(true);
    expect(document.activeElement).toBe(toggle());
    expect(toggle()).toBe(button);
  });

  it('DSH-007 AC18: the choice survives a reload, for this tournament only, and leaves the page times alone', async () => {
    writeTvPrefs('t1', { times: { tables: 60_000 }, hidden: ['sponsors'] });
    const first = renderTab(<TvScreen />);
    await screen.findByText('STÔL 1');
    fireEvent.click(toggle());
    first.unmount();
    renderTab(<TvScreen />);
    expect(isProjector()).toBe(true);
    expect(readTvLook('t2')).toBe('standard');
    expect(readTvPrefs('t1')).toEqual({ times: { tables: 60_000 }, hidden: ['sponsors'] });
    fireEvent.click(toggle());
    expect(readTvLook('t1')).toBe('standard');
  });

  it("DSH-007 AC18: a value that cannot be read, or a blocked storage, gives today's look and never fails", () => {
    window.localStorage.setItem(tvLookKey('t1'), '{"look":');
    expect(readTvLook('t1')).toBe('standard');
    const blocked = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    expect(readTvLook('t1')).toBe('standard');
    expect(() => writeTvLook('t1', 'projector')).not.toThrow();
    blocked.mockRestore();
    full.mockRestore();
  });

  it('DSH-007 AC18, AC14: the toggle shows and fades with the controls; a press while faded only shows it', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    renderTab(<TvScreen />);
    await screen.findByText('STÔL 1');
    const press = () => {
      fireEvent.pointerDown(toggle());
      fireEvent.click(toggle(), { detail: 1 });
    };
    expect(toggle().dataset.awake).toBe('false');
    press();
    expect(toggle().dataset.awake).toBe('true');
    expect(isProjector()).toBe(false);
    press();
    expect(isProjector()).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(TV_CONTROLS_MS + 100); });
    expect(toggle().dataset.awake).toBe('false');
  });
});

describe("PLT-012 AC5: the theme's toggle in the top panel", () => {
  const themeToggle = () => document.querySelector<HTMLButtonElement>('header .theme-button')!;

  it.each(['standard', 'projector'] as const)('PLT-012 AC5, DSH-007 AC14: it stands beside the look\'s toggle, hides with the controls and switches the app (%s)', async (look) => {
    writeTvLook('t1', look);
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    renderTab(<TvScreen />);
    await screen.findAllByText('Mária Kováčová');
    expect(themeToggle().nextElementSibling).toBe(toggle());
    const press = () => {
      fireEvent.pointerDown(themeToggle());
      fireEvent.click(themeToggle(), { detail: 1 });
    };
    const before = document.documentElement.classList.contains('light');
    expect(themeToggle().dataset.awake).toBe('false');
    press();
    expect(themeToggle().dataset.awake).toBe('true');
    expect(document.documentElement.classList.contains('light')).toBe(before);
    press();
    expect(document.documentElement.classList.contains('light')).toBe(!before);
    await act(async () => { await vi.advanceTimersByTimeAsync(TV_CONTROLS_MS + 100); });
    expect(themeToggle().dataset.awake).toBe('false');
  });
});

describe('DSH-007 AC18: the projector mode shows the same pages', () => {
  beforeEach(() => writeTvLook('t1', 'projector'));

  it('DSH-007 AC18, AC7: the tables, the heading, the event and the progress', async () => {
    renderTab(<TvScreen />);
    expect((await screen.findAllByText('Mária Kováčová')).length).toBeGreaterThan(0);
    expect(title()).toBe('Práve pri stole');
    const header = within(document.querySelector('header')!);
    expect((await header.findByRole('region', { name: 'Priebeh turnaja' })).textContent).toContain('45 / 120 zápasov');
    expect(header.getByText('70')).toBeTruthy();
    expect(header.getByText('64')).toBeTruthy();
    expect(header.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('37');
    expect(header.getByText(/RALLY — SLOVENSKÝ POHÁR/)).toBeTruthy();
    expect(header.getByText('NAŽIVO')).toBeTruthy();
  });

  it('DSH-007 AC18, AC4: the standings, the bracket under its division and the sponsors open from their dots', async () => {
    renderTab(<TvScreen />);
    await screen.findByRole('button', { name: 'Prejsť na: Partneri turnaja' });
    openStep(/^Prejsť na: Ženy — skupiny/);
    expect(title()).toBe('Ženy — skupiny');
    expect(document.querySelector('.tv-group-card')!.textContent).toContain('Zuzana Balážová');
    openStep(/^Prejsť na: Pavúk play-off/);
    expect(title()).toBe('Pavúk play-off — Muži 18–35');
    expect(document.querySelector('.tv-playoff')!.textContent).toContain('Ján Varga');
    openStep(/^Prejsť na: Partneri turnaja/);
    expect(document.querySelector('.tv-sponsors')!.textContent).toContain('Pekáreň Kováč');
  });

  it('DSH-007 AC18, AC3: more than 6 tables are two pages, counted in the header', async () => {
    reads.tables.mockResolvedValue(okJson({ tables: Array.from({ length: 7 }, (_, i) => table({ id: `t${i}`, label: String(i + 1), status: 'free', current: null, queue: [] })) }));
    renderTab(<TvScreen />);
    await waitFor(() => expect(document.querySelectorAll('.tv-wall-card')).toHaveLength(4));
    expect(document.querySelector('.tv-wall')!.getAttribute('data-density')).toBe('4');
    expect(document.querySelector('.tv-wall-page')!.textContent).toBe('Strana 1 / 2');
  });

  it("DSH-007 AC18, I18N-004: the card's names and figures and the header's figures are in Barlow Condensed, and nothing of today's look is", async () => {
    const big = card();
    for (const selector of ['.tv-wall-label', '.tv-wall-sets', '.tv-wall-points']) {
      const figures = [...big.querySelectorAll(selector)];
      expect(figures.length, selector).toBeGreaterThan(0);
      for (const figure of figures) expect(figure.classList.contains('font-projector'), selector).toBe(true);
    }
    expect(big.querySelector('.tv-wall-player')!.closest('.font-projector')).not.toBeNull();
    cleanup();
    renderTab(<TvScreen />);
    const header = within(document.querySelector('header')!);
    for (const figure of ['70', '64']) expect((await header.findByText(figure)).classList.contains('font-projector')).toBe(true);
    fireEvent.click(toggle());
    expect(document.querySelector('.font-projector')).toBeNull();
  });

  it('DSH-007 AC18, AC10: a paused TV says so in the header', async () => {
    renderTab(<TvScreen />);
    fireEvent.click(await screen.findByRole('button', { name: 'Pozastaviť' }));
    expect(within(document.querySelector('header')!).getByText('POZASTAVENÉ')).toBeTruthy();
    expect(screen.queryByText('NAŽIVO')).toBeNull();
  });

  it('DSH-007 AC18, AC6: without a connection the last tables stay with the offline badge, also while paused', async () => {
    const live = fakeLiveClient();
    renderTab(<TvScreen />, live);
    await screen.findAllByText('Mária Kováčová');
    expect(document.querySelector('header [data-state="offline"]')).toBeNull();
    act(() => live.setConnection({ connected: false, since: 1, wanted: true }));
    expect(screen.getAllByText('Mária Kováčová').length).toBeGreaterThan(0);
    expect(document.querySelector('header [data-state="offline"]')!.textContent).toBe('BEZ SPOJENIA');
    fireEvent.click(screen.getByRole('button', { name: 'Pozastaviť' }));
    expect(document.querySelector('header [data-state="offline"]')).not.toBeNull();
  });

  it('DSH-007 AC18, AC2: a point tapped on the phone moves the large figure', async () => {
    const { queryClient } = renderTab(<TvScreen />);
    await screen.findAllByText('Mária Kováčová');
    expect(texts(document, '.tv-wall-points')).toEqual(['7', '5']);
    act(() => {
      queryClient.setQueryData<LiveTableEntry>(liveKeys.table('t1'), {
        seq: 9,
        score: { match: 'm1', sets: [1, 1], points: [8, 5], setIndex: 2, server: 'B', timeoutEndsAt: null },
      } as LiveTableEntry);
    });
    await waitFor(() => expect(texts(document, '.tv-wall-points')).toEqual(['8', '5']));
  });

  it('DSH-007 AC18, PRV-001: no sex or age reaches the screen', async () => {
    // The clock at which the match has run for 15:00: a running time is not the age of 15 (it failed by the time of day).
    vi.useFakeTimers({ toFake: ['Date'], now: T0 + 300_000 });
    renderTab(<TvScreen />);
    await screen.findAllByText('Mária Kováčová');
    expect(document.body.innerHTML).not.toMatch(/\bage\b|\bsex\b/);
    expect(texts(document, '.tv-wall-match-time')).toEqual(['15:00']);
    expect(document.querySelector('.tv-wall')!.textContent!.replace(/\d+(:\d{2})+/g, ' ')).not.toMatch(/\b15\b/);
  });
});

describe('DSH-007 AC18: a table card in the projector mode', () => {
  it('DSH-007 AC18, AC2: the full names, the sets won, the set in play, the finished sets, the referee and the times', () => {
    const el = card();
    expect(el.getAttribute('aria-label')).toBe('STÔL 1');
    expect(texts(el, '.tv-wall-player')).toEqual(['Mária Kováčová', 'Lucia Szabová']);
    expect(texts(el, '.tv-wall-sets')).toEqual(['1', '1']);
    expect(texts(el, '.tv-wall-points')).toEqual(['7', '5']);
    expect(texts(el, '.tv-wall-set')).toEqual(['11:8', '4:11']);
    expect(el.textContent).toContain('Skupina B');
    expect(el.textContent).toContain('SET PREBIEHA');
    expect(el.textContent).toContain('Rozh. Dušan Hudák');
    expect(el.textContent).toContain('Z 5');
    expect(within(el).getByText('NAJLEPŠÍ Z 5')).toBeTruthy();
    expect(el.textContent).toContain('SET 3');
    expect(texts(el, '.tv-wall-set-time')).toEqual(['01:05']);
    expect(texts(el, '.tv-wall-match-time')).toEqual(['10:00']);
    expect(el.querySelector('[data-side="A"] .tv-wall-serve')).not.toBeNull();
    expect(el.querySelector('[data-side="B"] .tv-wall-serve')).toBeNull();
    expect(texts(el, '.tv-row-label')[0]).toBe('Sety 1, 1. set 11, 2. set 4, 3. set 7, podáva');
  });

  it('DSH-007 AC18, SCO-015 AC6: the finished sets follow the order of the rows', () => {
    const el = card({ current: current({ startLeft: 'B' }) });
    expect(texts(el, '.tv-wall-player')).toEqual(['Lucia Szabová', 'Mária Kováčová']);
    expect(texts(el, '.tv-wall-set')).toEqual(['8:11', '11:4']);
  });

  it('DSH-007 AC18, AC2: a finished match keeps its score with no serve dot and no running time', () => {
    const el = card({ current: current({ sets: [3, 1], points: [11, 6], setIndex: 3, games: [[11, 8], [4, 11], [11, 9], [11, 6]].map(([pointsA, pointsB], i) => ({ index: i + 1, pointsA, pointsB })) }) });
    expect(el.dataset.state).toBe('finished');
    expect(el.textContent).toContain('ZÁPAS UKONČENÝ');
    expect(el.querySelector('.tv-wall-serve')).toBeNull();
    expect(el.querySelector('.tv-wall-set-time')).toBeNull();
    expect(texts(el, '.tv-wall-set')).toHaveLength(3);
  });

  it('DSH-007 AC18, AC2: a time-out shows who took it and the countdown beside the score', () => {
    const el = card({ current: current({ timeoutEndsAt: iso(T0 + 42_000), timeoutPlayer: 'B' }) });
    expect(el.dataset.state).toBe('timeout');
    expect(el.textContent).toContain('ODDYCHOVÝ ČAS');
    expect(within(el).getByRole('timer').getAttribute('aria-label')).toBe('Oddychový čas: Lucia Szabová, zostáva 00:42');
    expect(texts(el, '.tv-wall-points')).toEqual(['7', '5']);
  });

  it('DSH-007 AC18, AC2: the next two games of the queue with their stage; a called match is the card itself', () => {
    expect(texts(card(), '.tv-wall-queue [data-match-id]')).toHaveLength(2);
    cleanup();
    const el = card({ status: 'free', current: null, queue: [queued('q1', 0, true), queued('q2', 1)] });
    expect(el.dataset.state).toBe('called');
    expect(texts(el, '.tv-wall-player')).toEqual(['Ján Varga q1', 'Martin Tóth']);
    expect(el.textContent).toContain('VYHLÁSENÝ');
    const next = texts(el, '.tv-wall-queue [data-match-id]');
    expect(next).toHaveLength(1);
    expect(next[0]).toContain('Štvrťfinále');
  });

  it('DSH-007 AC18: with 6 tables one game stands under a score, two under a called match, and a time-out takes their room (#1726)', () => {
    const games = (over: Record<string, unknown>, density: 2 | 4 | 6) => {
      const { container } = render(<ProjectorTableCard table={table(over)} live={undefined} now={T0} density={density} />);
      const count = container.querySelectorAll('.tv-wall-queue [data-match-id]').length;
      cleanup();
      return count;
    };
    const timeout = { current: current({ timeoutEndsAt: iso(T0 + 42_000), timeoutPlayer: 'B' }) };
    const called = { status: 'free', current: null, queue: [queued('q1', 0, true), queued('q2', 1), queued('q3', 2)] };
    expect([games({}, 6), games({}, 4), games({}, 2)]).toEqual([1, 2, 2]);
    expect([games(timeout, 6), games(timeout, 4), games(timeout, 2)]).toEqual([0, 1, 1]);
    expect(games(called, 6)).toBe(2);
  });

  it('DSH-007 AC18, AC2: a free table and one out of service', () => {
    const free = card({ status: 'free', current: null, queue: [] });
    expect(free.textContent).toContain('Stôl je voľný');
    expect(free.textContent).toContain('Žiadne ďalšie zápasy v rade');
    cleanup();
    const out = card({ status: 'out_of_service', current: null, queue: [] });
    expect(out.textContent).toContain('Stôl je mimo prevádzky');
    expect(out.querySelector('.tv-wall-queue')).toBeNull();
  });
});

describe("DSH-007 AC18: the projector's sizes", () => {
  it('DSH-007 AC18: a name takes the largest size that fits, and never less than the smallest (#1726)', () => {
    expect(largestFit(44, 132, () => true)).toBe(132);
    expect(largestFit(44, 132, (size) => size <= 71)).toBeGreaterThan(70);
    expect(largestFit(44, 132, (size) => size <= 71)).toBeLessThanOrEqual(71);
    expect(largestFit(44, 132, () => false)).toBe(44);
  });

  it('DSH-007 AC18, AC4: the standings are split for the larger rows, whole groups only', () => {
    const groups = Array.from({ length: 7 }, (_, i) => ({ id: i, players: 6 }));
    const pages = tvStandingsPages(groups, (g) => g.players, { width: 1900, height: 932 }, TV_PROJECTOR_STANDINGS);
    // Three columns of 422 px cards: two rows fit 932 px.
    expect(pages.map((p) => p.length)).toEqual([6, 1]);
  });
});

describe('DSH-007 AC1: a page fits from its first frame', () => {
  it('DSH-007 AC1: a taller page is scaled as soon as it comes, before any resize is reported', () => {
    let height = 600;
    const sizes = { clientWidth: 1720, clientHeight: 700, scrollWidth: 1720 };
    const spies = Object.entries(sizes).map(([key, value]) => vi.spyOn(HTMLElement.prototype, key as 'clientWidth', 'get').mockReturnValue(value));
    spies.push(vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => height));
    const { container, rerender } = render(<TvFit>1</TvFit>);
    const scale = () => container.querySelector<HTMLElement>('.tv-fit')!.dataset.scale;
    expect(scale()).toBe('1');
    height = 1000;
    rerender(<TvFit>2</TvFit>);
    expect(scale()).toBe('0.7');
    spies.forEach((spy) => spy.mockRestore());
  });
});
