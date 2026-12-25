// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { liveKeys } from '@/lib/live';
import { TvScreen, TV_TICK_MS } from '../TvScreen';
import { TV_CONTROLS_MS } from '../TvControls';
import { readTvPrefs, tvPrefsKey, writeTvPrefs } from '../tv-prefs';
import { okJson, renderTab } from '../../dashboard/__tests__/tab-helpers';
import '@/lib/i18n';

const reads = vi.hoisted(() => ({ tables: vi.fn(), standings: vi.fn(), tournament: vi.fn(), bracket: vi.fn(), sponsors: vi.fn(), progress: vi.fn() }));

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
        tables: { $get: reads.tables },
        standings: { $get: reads.standings },
        tournament: { $get: reads.tournament },
        bracket: { $get: reads.bracket },
        t: { ':tournamentId': { sponsors: { $get: reads.sponsors }, progress: { $get: reads.progress } } },
      },
    },
  },
}));

const tables = (count: number) =>
  okJson({ tables: Array.from({ length: count }, (_, i) => ({ id: `t${i + 1}`, label: String(i + 1), status: 'free', seq: 0, current: null, queue: [] })) });

const row = (playerId: string, name: string) => ({
  position: 1, tied: false, playerId, name, played: 0, won: 0, lost: 0, points: 0, setsFor: 0, setsAgainst: 0, pointsFor: 0, pointsAgainst: 0,
});
const standings = (...names: string[]) =>
  okJson({
    divisions: names.map((name, order) => ({
      id: `d-${name}`, name, stage: 'group_stage', order,
      groups: [{ id: `g-${name}`, name: 'Skupina A', standings: [row(`p-${name}`, 'Tomáš Hruška')], fixtures: [] }],
    })),
  });

const match = (id: string) => ({
  id, stage: 'playoff', round: 1, status: 'scheduled', called: false, playerA: { id: 'p5', name: 'Ján Varga' }, playerB: { id: 'p6', name: 'Martin Tóth' },
  sets: [], setsWonA: null, setsWonB: null, winnerId: null, tableLabel: null, nextMatchId: null, nextSlot: null, loserNextMatchId: null, loserNextSlot: null,
});
const brackets = (...names: string[]) =>
  okJson({ divisions: names.map((name) => ({ id: `d-${name}`, name, stage: 'playoffs', rounds: [{ round: 1, matches: [match(`m-${name}`)] }], thirdPlace: null })) });
const sponsors = okJson({
  sponsors: [{ id: 'o', name: 'Pekáreň Kováč', category: 'other', publicText: null, websiteUrl: null, logoUrl: null, cateringItem: null, thankYouText: null }],
});

const TIMERS = ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] as const;

beforeEach(() => {
  window.history.replaceState(null, '', '/t/t1/tv');
  window.localStorage.clear();
  reads.tables.mockReset().mockResolvedValue(tables(3));
  reads.standings.mockReset().mockResolvedValue(standings('Deti', 'Ženy'));
  reads.bracket.mockReset().mockResolvedValue(brackets('Muži 18–35', 'Muži 36–65'));
  reads.sponsors.mockReset().mockResolvedValue(sponsors);
  reads.tournament.mockReset().mockResolvedValue(okJson({ name: 'Rally — Slovenský pohár', date: '2026-12-29', venue: 'Bratislava', support: null }));
  reads.progress.mockReset().mockResolvedValue(okJson({ presentPlayers: 70, playingPlayers: 64, playedMatches: 45, totalMatches: 120, playoffsPending: false }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

const title = () => screen.getByRole('heading', { level: 1 }).textContent;
const bar = () => screen.getByRole('group', { name: 'Ovládanie rotácie' });
const button = (name: string | RegExp) => within(bar()).getByRole<HTMLButtonElement>('button', { name });
const dots = () => [...bar().querySelectorAll<HTMLButtonElement>('.tv-dot')];
const dotNames = () => dots().map((d) => d.getAttribute('aria-label'));
const active = () => bar().querySelector('.tv-dot[aria-current="true"]')?.getAttribute('data-step');
const countdown = () => bar().querySelector('.tv-countdown')!.textContent;
const time = () => bar().querySelector('.tv-time')!.textContent;
const badge = () => screen.queryByText('POZASTAVENÉ');
/** jsdom does not tell a focus from the keyboard: here every focus is one. */
const keyboardFocus = () => {
  const real = Element.prototype.matches;
  return vi.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, selector: string) {
    return selector === ':focus-visible' ? this === document.activeElement : real.call(this, selector);
  });
};
const preview = () => bar().querySelector<HTMLElement>('.tv-preview');

/** The TV with every step on it: tables, two standings pages, a bracket and the sponsors. */
async function open(steps = 5) {
  vi.useFakeTimers({ toFake: [...TIMERS], shouldAdvanceTime: true });
  let clock = 0;
  const view = renderTab(<TvScreen now={() => clock} />);
  await waitFor(() => expect(dots()).toHaveLength(steps));
  await waitFor(() => expect(screen.queryByText('Načítavame stoly…')).toBeNull());
  const tick = async (ms: number) => {
    clock += ms;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TV_TICK_MS);
    });
  };
  return { ...view, tick };
}

describe('DSH-007 AC8: the controls in the footer', () => {
  it('DSH-007 AC8: pause, one dot per step, the countdown, the page time and the eye button', async () => {
    const { tick } = await open();
    expect(bar().closest('footer')).not.toBeNull();
    expect(dotNames()).toEqual([
      'Prejsť na: Stoly',
      'Prejsť na: Deti — skupiny, strana 1 / 2',
      'Prejsť na: Ženy — skupiny, strana 2 / 2',
      'Prejsť na: Pavúk play-off — Muži 18–35',
      'Prejsť na: Partneri turnaja',
    ]);
    expect(active()).toBe('tables-0');
    expect(time()).toBe('120 s');
    await tick(108_000);
    expect(countdown()).toBe('o 12 s');
    expect(button('Pozastaviť')).toBeTruthy();
    expect(button('−10 s: skrátiť čas strany Stoly')).toBeTruthy();
    expect(button('+10 s: predĺžiť čas strany Stoly')).toBeTruthy();
    expect(button('Skryť stranu z rotácie: Stoly')).toBeTruthy();
  });

  it('DSH-007 AC8: with two pages the tables stay one step, alternating inside it', async () => {
    reads.tables.mockResolvedValue(tables(7));
    const { tick } = await open();
    await tick(15_000);
    expect(screen.getByText('STRANA 2 / 2')).toBeTruthy();
    expect(active()).toBe('tables-0');
  });

  it('DSH-007 AC8: with no other page there is no countdown and the bar is full', async () => {
    reads.standings.mockResolvedValue(okJson({ divisions: [] }));
    reads.bracket.mockResolvedValue(okJson({ divisions: [] }));
    reads.sponsors.mockResolvedValue(okJson({ sponsors: [] }));
    const { tick } = await open(1);
    await tick(5_000);
    expect(countdown()).toBe('');
    expect(bar().querySelector<HTMLElement>('.tv-dot-fill')!.style.width).toBe('100%');
  });
});

describe('DSH-007 AC9: the dots', () => {
  it('DSH-007 AC9: a click opens the page from zero, the rotation goes on from there, and the active dot fills', async () => {
    const { tick } = await open();
    await tick(50_000);
    fireEvent.click(button(/Ženy/));
    expect(title()).toBe('Ženy — skupiny');
    expect([active(), countdown()]).toEqual(['standings-1', 'o 20 s']);
    const fill = () => parseFloat(bar().querySelector<HTMLElement>('.tv-dot-fill')!.style.width);
    const empty = fill();
    await tick(10_000);
    expect(fill()).toBeGreaterThan(empty);
    await tick(9_000);
    expect([title(), fill()]).toEqual(['Ženy — skupiny', 100]);
    await tick(1_000);
    expect(title()).toBe('Pavúk play-off');
  });

  it('DSH-007 AC9: opening the bracket shows this round’s division; the next round has the next one', async () => {
    const { tick } = await open();
    fireEvent.click(button(/Pavúk/));
    expect(document.querySelector('.tv-bracket')?.getAttribute('data-division-id')).toBe('d-Muži 18–35');
    await tick(40_000 + 20_000);
    expect(title()).toBe('Práve pri stole');
    expect(button('Prejsť na: Pavúk play-off — Muži 36–65')).toBeTruthy();
  });

  it('DSH-007 AC9: hovering a dot previews the real page with its name and time, hidden from a screen reader', async () => {
    const { queryClient } = await open();
    fireEvent.pointerMove(window, { clientX: 5, clientY: 5 });
    expect(preview()).toBeNull();
    fireEvent.pointerEnter(button(/Deti/).parentElement!);
    const shown = preview()!;
    expect(shown.querySelector('[data-group-id="g-Deti"]')?.textContent).toContain('Tomáš Hruška');
    expect(shown.querySelector('.tv-preview-name')?.textContent).toBe('Deti — skupiny, strana 1 / 220 s');
    expect([shown.getAttribute('aria-hidden'), shown.hasAttribute('inert')]).toEqual(['true', true]);
    expect(title()).toBe('Práve pri stole');
    // Live: new data reaches the preview.
    const next = standings('Deti', 'Ženy');
    const body = (await next.json()) as { divisions: Array<{ groups: Array<{ standings: Array<{ name: string }> }> }> };
    body.divisions[0]!.groups[0]!.standings[0]!.name = 'Peter Novák';
    act(() => queryClient.setQueryData(liveKeys.standings(), body));
    await waitFor(() => expect(preview()!.textContent).toContain('Peter Novák'));
    fireEvent.pointerLeave(button(/Deti/).parentElement!);
    expect(preview()).toBeNull();
  });

  it('DSH-007 AC9: a dot reached with the keyboard shows its preview too', async () => {
    await open();
    fireEvent.keyDown(window, { key: 'Tab' });
    keyboardFocus();
    act(() => button(/Partneri/).focus());
    expect(preview()?.querySelector('.tv-sponsors')?.textContent).toContain('Pekáreň Kováč');
    act(() => button(/Partneri/).blur());
    expect(preview()).toBeNull();
  });
});

describe('DSH-007 AC10: pause', () => {
  it('DSH-007 AC8, AC10: a paused bracket stays that division’s when another division’s bracket is confirmed', async () => {
    reads.bracket.mockResolvedValue(brackets('Muži 36–65'));
    const { tick, queryClient } = await open();
    await tick(120_000 + 40_000 + 40_000 + 20_000);
    fireEvent.click(button(/Pavúk/));
    fireEvent.click(button('Pozastaviť'));
    const shown = () => document.querySelector('.tv-bracket')?.getAttribute('data-division-id');
    expect(shown()).toBe('d-Muži 36–65');
    // The second round: a page found by its place would now be the new division's.
    const body = await brackets('Muži 36–65', 'Muži 18–35').json();
    act(() => queryClient.setQueryData(liveKeys.bracket(), body));
    await tick(1_000);
    expect(shown()).toBe('d-Muži 36–65');
    fireEvent.click(button('Pokračovať'));
    await tick(60_000);
    expect(title()).toBe('Práve pri stole');
    expect(button('Prejsť na: Pavúk play-off — Muži 18–35')).toBeTruthy();
  });

  it('DSH-007 AC10: the page stays with POZASTAVENÉ and live data until resumed, and goes on from the same point', async () => {
    const { tick, queryClient } = await open();
    await tick(100_000);
    fireEvent.click(button('Pozastaviť'));
    expect(badge()?.closest('.tv-title')).not.toBeNull();
    expect(countdown()).toBe('stojí');
    await tick(600_000);
    expect(title()).toBe('Práve pri stole');
    const body = await tables(3).json();
    body.tables[0].label = '9';
    act(() => queryClient.setQueryData(liveKeys.tables(), body));
    await waitFor(() => expect(screen.getByText('STÔL 9')).toBeTruthy());
    fireEvent.click(button('Pokračovať'));
    expect(badge()).toBeNull();
    expect(countdown()).toBe('o 20 s');
    await tick(20_000);
    expect(title()).toBe('Deti — skupiny');
  });

  it('DSH-007 AC8, AC10: a paused standings page stays that division’s when an earlier division gets its bracket', async () => {
    const { tick, queryClient } = await open();
    fireEvent.click(button(/Ženy/));
    fireEvent.click(button('Pozastaviť'));
    const body = await brackets('Muži 18–35', 'Deti').json();
    act(() => queryClient.setQueryData(liveKeys.bracket(), body));
    await waitFor(() => expect(dots()).toHaveLength(4));
    await tick(1_000);
    expect([title(), active()]).toEqual(['Ženy — skupiny', 'standings-0']);
    expect(badge()).not.toBeNull();
  });

  it('DSH-007 AC10: another page opened while paused stays paused, and a reload runs', async () => {
    const { tick, unmount } = await open();
    fireEvent.click(button('Pozastaviť'));
    fireEvent.click(button(/Pavúk/));
    await tick(300_000);
    expect(title()).toBe('Pavúk play-off');
    expect(badge()).not.toBeNull();
    unmount();
    await open();
    expect(badge()).toBeNull();
    expect(button('Pozastaviť')).toBeTruthy();
  });
});

describe('DSH-007 AC11: the page time', () => {
  it('DSH-007 AC11: ±10 s change the time of the kind of page on screen, down to 10 s', async () => {
    const { tick } = await open();
    fireEvent.click(button(/Deti/));
    fireEvent.click(button(/^\+10 s/));
    expect([time(), countdown()]).toEqual(['30 s', 'o 30 s']);
    fireEvent.click(button(/Ženy/));
    expect(time()).toBe('30 s');
    fireEvent.click(button(/^−10 s/));
    fireEvent.click(button(/^−10 s/));
    expect(time()).toBe('10 s');
    expect(button(/^−10 s/).disabled).toBe(true);
    await tick(10_000);
    expect([title(), time()]).toEqual(['Pavúk play-off', '40 s']);
  });

  it('DSH-007 AC11: a page already shown for its new time switches at once', async () => {
    const { tick } = await open();
    await tick(115_000);
    fireEvent.click(button(/^−10 s/));
    expect([title(), countdown()]).toEqual(['Deti — skupiny', 'o 20 s']);
  });

  it('DSH-007 AC11: at 5 minutes the longer button is disabled', async () => {
    writeTvPrefs('t1', { times: { tables: 290_000 }, hidden: [] });
    await open();
    fireEvent.click(button(/^\+10 s/));
    expect(time()).toBe('300 s');
    expect(button(/^\+10 s/).disabled).toBe(true);
  });
});

describe('DSH-007 AC12: hiding a page', () => {
  it('DSH-007 AC12: the TV leaves the hidden page and skips it; its dashed dot opens it and the eye puts it back', async () => {
    const { tick } = await open();
    fireEvent.click(button(/Deti/));
    fireEvent.click(button(/^Skryť stranu z rotácie/));
    expect(title()).toBe('Pavúk play-off');
    expect(dots().map((d) => d.dataset.hidden)).toEqual(['false', 'true', 'true', 'false', 'false']);
    await tick(60_000);
    expect(title()).toBe('Práve pri stole');
    await tick(120_000);
    expect(title()).toBe('Pavúk play-off');
    fireEvent.click(button('Prejsť na: Ženy — skupiny, strana 2 / 2 (skrytá v rotácii)'));
    expect(title()).toBe('Ženy — skupiny');
    await tick(5_000);
    fireEvent.click(button('Vrátiť stranu do rotácie: Ženy — skupiny, strana 2 / 2'));
    expect([title(), countdown()]).toEqual(['Ženy — skupiny', 'o 15 s']);
    expect(dots().every((d) => d.dataset.hidden === 'false')).toBe(true);
  });

  it('DSH-007 AC12: the last kind shown cannot be hidden', async () => {
    writeTvPrefs('t1', { times: {}, hidden: ['tables', 'standings', 'bracket'] });
    await open();
    expect(title()).toBe('Partneri turnaja');
    expect(button(/^Skryť stranu z rotácie/).disabled).toBe(true);
  });
});

describe('DSH-007 AC13: kept on this TV only', () => {
  it('DSH-007 AC13: times and hidden kinds survive a reload, per tournament, and nothing is sent', async () => {
    const send = vi.spyOn(globalThis, 'fetch');
    const first = await open();
    fireEvent.click(button(/^\+10 s/));
    fireEvent.click(button(/Deti/));
    fireEvent.click(button(/^Skryť/));
    first.unmount();
    expect(Object.keys(window.localStorage)).toEqual([tvPrefsKey('t1')]);
    await open();
    expect(time()).toBe('130 s');
    expect(dots()[1]!.dataset.hidden).toBe('true');
    expect(send).not.toHaveBeenCalled();
    expect(readTvPrefs('t2')).toEqual({ times: {}, hidden: [] });
  });

  it('DSH-007 AC13: a stored value that cannot be read is ignored and a time outside the limits goes to the nearest', () => {
    const stored = (value: string) => {
      window.localStorage.setItem(tvPrefsKey('t1'), value);
      return readTvPrefs('t1');
    };
    const none = { times: {}, hidden: [] };
    for (const bad of ['{', 'null', '7', '"x"', '{"times":7,"hidden":7}', '{"times":{"tables":"60000","other":1},"hidden":["other"]}']) expect(stored(bad)).toEqual(none);
    expect(stored('{"times":{"tables":1,"bracket":9999999,"support":34000},"hidden":["support","tables"]}')).toEqual({
      times: { tables: 10_000, bracket: 300_000, support: 30_000 },
      hidden: ['tables', 'support'],
    });
  });

  it('DSH-007 AC13: when the browser cannot store them they hold until the page is closed', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const { tick } = await open();
    fireEvent.click(button(/^\+10 s/));
    await tick(1_000);
    expect(time()).toBe('130 s');
  });
});

describe('DSH-007 AC14: the controls fade out', () => {
  const awake = () => bar().dataset.awake;
  const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

  it('DSH-007 AC14: they show for 5 s after the last move, touch or key', async () => {
    await open();
    expect(awake()).toBe('false');
    fireEvent.pointerMove(window, { clientX: 1, clientY: 1 });
    expect(awake()).toBe('true');
    await wait(TV_CONTROLS_MS - 500);
    fireEvent.pointerMove(window, { clientX: 2, clientY: 1 });
    await wait(TV_CONTROLS_MS - 500);
    expect(awake()).toBe('true');
    await wait(600);
    expect(awake()).toBe('false');
    // A mouse that stands still while the page changes under it wakes nothing.
    fireEvent.pointerMove(window, { clientX: 2, clientY: 1 });
    expect(awake()).toBe('false');
    fireEvent.pointerDown(window);
    expect(awake()).toBe('true');
    await wait(TV_CONTROLS_MS + 100);
    expect(awake()).toBe('false');
    // Asleep again, a real move wakes them.
    fireEvent.pointerMove(window, { clientX: 3, clientY: 1 });
    expect(awake()).toBe('true');
    await wait(TV_CONTROLS_MS + 100);
    fireEvent.keyDown(window, { key: 'a' });
    expect(awake()).toBe('true');
  });

  it('DSH-007 AC14: a touch on faded-out controls only shows them; the next one presses', async () => {
    await open();
    const tap = () => {
      fireEvent.pointerDown(button('Pozastaviť'), { pointerType: 'touch' });
      act(() => button('Pozastaviť').focus());
      fireEvent.click(button('Pozastaviť'), { detail: 1 });
    };
    tap();
    expect([awake(), badge(), document.activeElement]).toEqual(['true', null, document.body]);
    tap();
    expect(badge()).not.toBeNull();
  });

  it('DSH-007 AC14: they stay while a control reached with the keyboard has the focus', async () => {
    await open();
    fireEvent.keyDown(window, { key: 'Tab' });
    keyboardFocus();
    act(() => button('Pozastaviť').focus());
    await wait(TV_CONTROLS_MS * 3);
    expect(awake()).toBe('true');
    act(() => button('Pozastaviť').blur());
    await wait(TV_CONTROLS_MS + 100);
    expect(awake()).toBe('false');
  });
});

describe('DSH-007 AC15: the keys', () => {
  const press = (key: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(document.activeElement ?? window, { key, ...init });

  it('DSH-007 AC15: the arrows and Page Up/Down open the next and previous page that is not hidden, wherever the focus is', async () => {
    writeTvPrefs('t1', { times: {}, hidden: ['standings'] });
    await open();
    press('ArrowRight');
    expect(title()).toBe('Pavúk play-off');
    press('PageDown');
    expect(title()).toBe('Partneri turnaja');
    press('PageUp');
    expect(title()).toBe('Pavúk play-off');
    act(() => button('Pozastaviť').focus());
    press('ArrowLeft');
    expect(title()).toBe('Práve pri stole');
  });

  it('DSH-007 AC15: Space pauses, also after a mouse click on a button; on a control with the keyboard it is that control’s', async () => {
    await open();
    press(' ');
    expect(badge()).not.toBeNull();
    // A mouse click carries a click count: the button lets the focus go.
    const dot = button(/Deti/);
    act(() => dot.focus());
    fireEvent.click(dot, { detail: 1 });
    expect(document.activeElement).toBe(document.body);
    press(' ');
    expect(badge()).toBeNull();
    act(() => dot.focus());
    fireEvent.click(dot, { detail: 0 });
    expect(document.activeElement).toBe(dot);
    expect(press(' ')).toBe(true);
    expect(badge()).toBeNull();
  });

  it('DSH-007 AC15: a key with Alt, Ctrl or Meta is the browser’s', async () => {
    await open();
    for (const mod of ['altKey', 'ctrlKey', 'metaKey'] as const) expect(press('ArrowRight', { [mod]: true })).toBe(true);
    expect(title()).toBe('Práve pri stole');
  });
});

describe('DSH-007 AC16: names, and small screens', () => {
  it('DSH-007 AC16: every control is a real button with a name', async () => {
    await open();
    const all = within(bar()).getAllByRole('button');
    expect(all).toHaveLength(5 + 4);
    for (const b of all) {
      expect([b.tagName, b.getAttribute('type')]).toEqual(['BUTTON', 'button']);
      expect(b.getAttribute('aria-label')).toBeTruthy();
    }
  });

  it('DSH-007 AC16: below the TV layout they do not fade, have no previews and no keys', async () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }));
    try {
      await open(4);
      expect(bar().dataset.awake).toBe('true');
      expect(fireEvent.keyDown(window, { key: 'ArrowRight' })).toBe(true);
      expect(title()).toBe('Práve pri stole');
      fireEvent.pointerEnter(dots()[1]!.parentElement!);
      expect(preview()).toBeNull();
      fireEvent.click(dots()[1]!);
      expect(title()).toBe('Tabuľky skupín');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
