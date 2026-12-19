// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen, within } from '@testing-library/react';
import { liveKeys } from '@/lib/live';
import { TablesTab } from '../TablesTab';
import { tableCardView } from '../tables-model';
import { okJson, renderTab } from './tab-helpers';
import '@/lib/i18n';
/** #1250: each player's row as [sets won, points of the set in play], top to bottom. */
const score = (item: HTMLElement) =>
  Array.from(item.querySelectorAll('.table-score')).map((row) => [
    row.querySelector('.table-sets')?.textContent,
    row.querySelector('.table-points')?.textContent,
  ]);


const tablesGet = vi.fn();

vi.mock('@/lib/api', () => ({
  api: {
    api: {
      public: {
        tables: { $get: (...args: unknown[]) => tablesGet(...args) },
      },
    },
  },
}));

// Synthetic snapshot in the shape of `GET /api/public/tables` (names from docs/05-slovak.md).
function table(over: Record<string, unknown> = {}) {
  return {
    id: 't1',
    label: 'Stôl 1',
    status: 'free',
    seq: 1,
    current: null,
    queue: [],
    ...over,
  };
}

const playing = {
  matchId: 'm1',
  status: 'in_play',
  playerA: 'Mária Kováčová',
  playerB: 'Peter Novák',
  bestOf: 5,
  sets: [1, 0],
  points: [7, 5],
  setIndex: 1,
  server: 'A',
  timeoutEndsAt: null,
};

const queued = (over: Record<string, unknown> = {}) => ({
  matchId: 'm2',
  position: 2,
  called: false,
  playerA: 'Ján Horváth',
  playerB: 'Zuzana Hudecová',
  ...over,
});

function nextOf(item: HTMLElement) {
  return item.querySelector('.table-next')?.textContent ?? '';
}

async function card(label: string) {
  const heading = await screen.findByRole('heading', { name: label });
  return heading.closest('article') as HTMLElement;
}

beforeEach(() => {
  tablesGet.mockReset().mockResolvedValue(okJson({ tables: [] }));
});

afterEach(() => {
  cleanup();
});

describe('DSH-002 AC1: one card per table with its status, the match in play and the next match of its queue', () => {
  it('DSH-002 AC1: shows one card per table, in the order the server lists them, with its status', async () => {
    tablesGet.mockResolvedValue(
      okJson({
        tables: [
          table({ id: 't1', label: 'Stôl 1', status: 'in_play', current: playing }),
          table({ id: 't2', label: 'Stôl 2', status: 'free' }),
          table({ id: 't3', label: 'Stôl 3', status: 'out_of_service' }),
        ],
      }),
    );
    const { container } = renderTab(<TablesTab />);
    await screen.findByRole('heading', { name: 'Stôl 1' });
    const labels = [...container.querySelectorAll('.table-number')].map((el) => el.textContent);
    expect(labels).toEqual(['Stôl 1', 'Stôl 2', 'Stôl 3']);
    expect(within(await card('Stôl 1')).getByText('NAŽIVO')).toBeTruthy();
    expect(within(await card('Stôl 2')).getByText('VOĽNÝ')).toBeTruthy();
    expect(within(await card('Stôl 3')).getByText('MIMO PREVÁDZKY')).toBeTruthy();
  });

  it('DSH-002 AC1: the card of a table in play shows both players with their sets, and the points of the set in play', async () => {
    tablesGet.mockResolvedValue(okJson({ tables: [table({ status: 'in_play', current: playing })] }));
    renderTab(<TablesTab />);
    const item = await card('Stôl 1');
    expect(within(item).getByText('Mária Kováčová')).toBeTruthy();
    expect(within(item).getByText('Peter Novák')).toBeTruthy();
    // #1250: each row is a scoreboard, the sets won beside the points of the set in play; no separate SET line.
    expect(score(item)).toEqual([['1', '7'], ['0', '5']]);
    expect(item.querySelector('.table-score')?.getAttribute('aria-label')).toBe('Sety 1, body 7');
    expect(item.querySelector('.table-score-head')?.textContent).toBe('SETYBODY');
    expect(item.textContent).not.toContain('SET 2 ·');
  });

  it('DSH-002 AC1: the next match is the first row of the table\'s own queue, marked when it is called', async () => {
    tablesGet.mockResolvedValue(
      okJson({
        tables: [
          table({ status: 'in_play', current: playing, queue: [queued({ called: true }), queued({ matchId: 'm3', playerA: 'Lucia Szabová', playerB: 'Eva Kráľová' })] }),
          table({ id: 't2', label: 'Stôl 2', status: 'free', queue: [queued({ matchId: 'm9', playerA: 'Tomáš Blaho', playerB: 'Dana Mikulová' })] }),
        ],
      }),
    );
    renderTab(<TablesTab />);
    const first = await card('Stôl 1');
    expect(nextOf(first)).toContain('Ján Horváth');
    expect(nextOf(first)).toContain('Zuzana Hudecová');
    expect(within(first).getByText('VYHLÁSENÝ')).toBeTruthy();
    expect(within(first).queryByText('Lucia Szabová')).toBeNull();
    const second = await card('Stôl 2');
    expect(nextOf(second)).toContain('Tomáš Blaho');
    expect(within(second).queryByText('VYHLÁSENÝ')).toBeNull();
  });

  it('DSH-002 AC1: a free table with no queue says it is ready and that no next match is queued', async () => {
    tablesGet.mockResolvedValue(okJson({ tables: [table()] }));
    renderTab(<TablesTab />);
    const item = await card('Stôl 1');
    expect(within(item).getByText('Stôl je pripravený')).toBeTruthy();
    expect(within(item).getByText('Vo fronte stola nie sú ďalšie zápasy')).toBeTruthy();
  });

  it('DSH-002 AC1: an out-of-service table says so and still lists its queue', async () => {
    tablesGet.mockResolvedValue(okJson({ tables: [table({ status: 'out_of_service', queue: [queued()] })] }));
    renderTab(<TablesTab />);
    const item = await card('Stôl 1');
    expect(within(item).getByText('Stôl je mimo prevádzky')).toBeTruthy();
    expect(nextOf(item)).toContain('Ján Horváth');
  });

  it('DSH-002 AC1: a live score of the match in play replaces the snapshot points for that match only', async () => {
    tablesGet.mockResolvedValue(okJson({ tables: [table({ status: 'in_play', current: playing })] }));
    const { queryClient } = renderTab(<TablesTab />);
    await screen.findByRole('heading', { name: 'Stôl 1' });
    await act(async () => {
      queryClient.setQueryData(liveKeys.table('t1'), {
        seq: 2,
        score: { match: 'm1', sets: [1, 0], points: [8, 9], server: 'B', setIndex: 1, timeoutEndsAt: null },
      });
    });
    expect(score(await card('Stôl 1'))).toEqual([['1', '8'], ['0', '9']]);
  });

  it('DSH-002 AC1: a live score of another match does not change the card', async () => {
    tablesGet.mockResolvedValue(okJson({ tables: [table({ status: 'in_play', current: playing })] }));
    const { queryClient } = renderTab(<TablesTab />);
    await screen.findByRole('heading', { name: 'Stôl 1' });
    await act(async () => {
      queryClient.setQueryData(liveKeys.table('t1'), {
        seq: 2,
        score: { match: 'm-other', sets: [0, 0], points: [1, 1], server: 'A', setIndex: 0, timeoutEndsAt: null },
      });
    });
    expect(score(await card('Stôl 1'))).toEqual([['1', '7'], ['0', '5']]);
  });

  it('DSH-002 AC1: the card model reads the snapshot when there is no live score', () => {
    const view = tableCardView(table({ status: 'in_play', current: playing, queue: [queued()] }) as never, undefined);
    expect(view.current).toMatchObject({ setsA: 1, setsB: 0, pointsA: 7, pointsB: 5, setNumber: 2 });
    expect(view.next).toEqual({ playerA: 'Ján Horváth', playerB: 'Zuzana Hudecová', called: false });
  });

  it('DSH-002 AC1: shows the empty state when there are no tables, and the error state with a retry', async () => {
    const { unmount } = renderTab(<TablesTab />);
    expect(await screen.findByText('Žiadne stoly')).toBeTruthy();
    unmount();
    cleanup();
    tablesGet.mockResolvedValue({ ok: false, json: async () => ({}) });
    renderTab(<TablesTab />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Skúsiť znova' })).toBeTruthy();
  });

  it('DSH-002 AC1 / PRV-001: the cards show names only, never age or sex', async () => {
    tablesGet.mockResolvedValue(okJson({ tables: [table({ status: 'in_play', current: playing, queue: [queued()] })] }));
    const { container } = renderTab(<TablesTab />);
    await screen.findByRole('heading', { name: 'Stôl 1' });
    const text = container.textContent ?? '';
    expect(text).not.toMatch(/\bvek\b|pohlavie|rokov|\b\d{4}\b/i);
  });
});

describe('DSH-002 AC2: the cards and used timeouts of the match in play', () => {
  it('DSH-002 AC2: each card given and each timeout used shows beside that player\'s name', async () => {
    const marked = {
      ...playing,
      cards: { A: { yellow: true, red: false }, B: { yellow: false, red: false } },
      timeoutUsed: { A: false, B: true },
    };
    tablesGet.mockResolvedValue(okJson({ tables: [table({ status: 'in_play', current: marked })] }));
    renderTab(<TablesTab />);
    const el = await card('Stôl 1');
    const [a, b] = Array.from(el.querySelectorAll('.table-match-player'));
    expect(within(a as HTMLElement).getByRole('img', { name: 'Žltá karta' })).toBeTruthy();
    expect(within(a as HTMLElement).queryByRole('img', { name: 'Oddychový čas využitý' })).toBeNull();
    expect(within(b as HTMLElement).getByRole('img', { name: 'Oddychový čas využitý' })).toBeTruthy();
    expect(within(b as HTMLElement).queryByRole('img', { name: 'Žltá karta' })).toBeNull();
  });

  it('DSH-002 AC2: a match with no card and no timeout used shows no marks', async () => {
    tablesGet.mockResolvedValue(okJson({ tables: [table({ status: 'in_play', current: playing })] }));
    renderTab(<TablesTab />);
    const el = await card('Stôl 1');
    expect(el.querySelectorAll('.player-marks')).toHaveLength(0);
  });
});

describe('DSH-002 item 3 (#1086): the public table card switches to a timeout view while a timeout runs', () => {
  it('DSH-002 item 3: the card names who took the timeout, counts down and keeps the score', async () => {
    const ends = new Date(Date.now() + 40_000).toISOString();
    tablesGet.mockResolvedValue(okJson({ tables: [table({ status: 'in_play', current: { ...playing, timeoutEndsAt: ends, timeoutPlayer: 'A' } })] }));
    renderTab(<TablesTab />);
    const item = await card('Stôl 1');
    const view = within(item).getByRole('timer');
    expect(view.textContent).toContain('ODDYCHOVÝ ČAS');
    expect(view.querySelector('.table-timeout-who')?.textContent).toBe('Mária Kováčová');
    expect(view.querySelector('.table-timeout-left')?.textContent).toMatch(/^00:(39|40)$/);
    expect(view.getAttribute('aria-label')).toMatch(/^Oddychový čas: Mária Kováčová, zostáva 00:(39|40)$/);
    // The score stays readable below: names with the sets won and the points of the set in play.
    expect(score(item)).toEqual([['1', '7'], ['0', '5']]);
  });

  it('DSH-002 item 3: no timeout view without a running timeout, once it ended, or without a player (an older server)', () => {
    const past = new Date(Date.now() - 1_000).toISOString();
    const soon = new Date(Date.now() + 30_000).toISOString();
    expect(tableCardView(table({ status: 'in_play', current: playing }) as never, undefined).current?.timeout).toBeNull();
    expect(tableCardView(table({ status: 'in_play', current: { ...playing, timeoutEndsAt: soon } }) as never, undefined).current?.timeout).toBeNull();
    // The model keeps the end; the card shows the view only while the end is ahead of the clock.
    expect(tableCardView(table({ status: 'in_play', current: { ...playing, timeoutEndsAt: past, timeoutPlayer: 'B' } }) as never, undefined).current?.timeout).toEqual({ side: 'B', endsAt: past });
    // A live score that cancelled the timeout wins over the read.
    const live = { match: 'm1', sets: [1, 0] as [number, number], points: [7, 5] as [number, number], server: 'A' as const, setIndex: 1, timeoutEndsAt: null };
    expect(tableCardView(table({ status: 'in_play', current: { ...playing, timeoutEndsAt: soon, timeoutPlayer: 'B' } }) as never, live).current?.timeout).toBeNull();
  });
});

describe('DSH-002 item 3 (#1086): the public card returns to its normal view', () => {
  it('DSH-002 item 3: a timeout whose end has passed shows the normal card, the score at its normal size', async () => {
    const past = new Date(Date.now() - 2_000).toISOString();
    tablesGet.mockResolvedValue(okJson({ tables: [table({ status: 'in_play', current: { ...playing, timeoutEndsAt: past, timeoutPlayer: 'B' } })] }));
    renderTab(<TablesTab />);
    const item = await card('Stôl 1');
    expect(within(item).queryByRole('timer')).toBeNull();
    expect(item.querySelector('.table-current')?.classList.contains('table-current-timeout')).toBe(false);
    expect(score(item)).toEqual([['1', '7'], ['0', '5']]);
  });

  it('DSH-002 item 3: while it runs the score block takes the grown timeout style', async () => {
    const ends = new Date(Date.now() + 30_000).toISOString();
    tablesGet.mockResolvedValue(okJson({ tables: [table({ status: 'in_play', current: { ...playing, timeoutEndsAt: ends, timeoutPlayer: 'B' } })] }));
    renderTab(<TablesTab />);
    const item = await card('Stôl 1');
    expect(item.querySelector('.table-current')?.classList.contains('table-current-timeout')).toBe(true);
    expect(within(item).getByRole('timer').querySelector('.table-timeout-who')?.textContent).toBe('Peter Novák');
  });
});
