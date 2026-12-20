// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { liveKeys, type LiveScore, type LiveTableEntry } from '@/lib/live';
import { TvTableCard } from '../TvTableCard';
import { TvScreen } from '../TvScreen';
import type { PublicTable } from '../tv-api';
import { okJson, renderTab } from '../../dashboard/__tests__/tab-helpers';
import '@/lib/i18n';
/** DSH-007 item 2 (#1250): the sets won, read from each player's row, as "a : b". */
const setsOf = (root: ParentNode) => Array.from(root.querySelectorAll('.tv-row-sets')).map((s) => s.textContent).join(' : ');
/** DSH-007 item 2 (#1308): a row's points per set column, in set order. */
const setCells = (row: Element) => Array.from(row.querySelectorAll('.tv-row-set')).map((c) => c.textContent);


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

/** A synthetic table (names from docs/05-slovak.md). */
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

const free = (over: Partial<PublicTable> = {}): PublicTable => ({
  id: 't2',
  label: '2',
  status: 'free',
  seq: 0,
  current: null,
  queue: [],
  ...over,
});

const score = (over: Partial<LiveScore> = {}): LiveScore => ({
  match: 'm1',
  sets: [1, 0],
  points: [7, 5],
  server: 'A',
  setIndex: 1,
  timeoutEndsAt: null,
  ...over,
});

/** The card's next-games rows, as the screen reads them. */
const nextGames = (el: HTMLElement) =>
  Array.from(el.querySelectorAll('.tv-card-upnext .tv-queue-row')).map((row) =>
    Array.from(row.children)
      .map((part) => (part.textContent ?? '').replace(/\s+/g, ' ').trim())
      .join(' '),
  );

const queued = (matchId: string, position: number, playerA: string | null, playerB: string | null, called = false) => ({
  matchId,
  position,
  called,
  playerA,
  playerB,
});

function card(table: PublicTable, live?: LiveScore) {
  render(<TvTableCard table={table} live={live} />);
  return screen.getByRole('article');
}

const rows = (el: HTMLElement) =>
  Array.from(el.querySelectorAll('.tv-player-row')).map((row) => [
    row.querySelector('.tv-player-name')?.textContent,
    row.querySelector('.tv-row-points')?.textContent ?? null,
  ]);

beforeEach(() => {
  tablesGet.mockReset().mockResolvedValue(okJson({ tables: [inPlay(), free()] }));
  standingsGet.mockReset().mockResolvedValue(okJson({ divisions: [] }));
  tournamentGet.mockReset().mockResolvedValue(
    okJson({ name: 'Rally — Slovenský pohár', date: '2026-12-29', venue: 'Bratislava', divisions: [] }),
  );
});

afterEach(() => cleanup());

describe('DSH-007 AC2: one card per table with label, status, players, sets won and points', () => {
  it('DSH-007 AC2: an idle table shows its label and that it is free, with no players or score', () => {
    const el = card(free());
    expect(within(el).getByText('STÔL 2')).toBeTruthy();
    expect(within(el).getByText('Stôl je voľný')).toBeTruthy();
    expect(el.querySelector('.tv-set-history')).toBeNull();
    expect(el.querySelector('strong')).toBeNull();
    expect(el.className).not.toContain('tv-active-session');
  });

  it('DSH-007 AC2: an out-of-service table says so, even with a called match in its queue', () => {
    const el = card(
      free({ status: 'out_of_service', queue: [{ matchId: 'm9', position: 1, called: true, playerA: 'Ján Horváth', playerB: 'Peter Novák' }] }),
    );
    expect(within(el).getByText('Stôl je mimo prevádzky')).toBeTruthy();
    expect(within(el).queryByText('Ján Horváth')).toBeNull();
  });

  it('DSH-007 AC2: a live match shows both full names, the points of the set in play, the sets won and that the set is in play', () => {
    const el = card(inPlay());
    expect(within(el).getByText('STÔL 1')).toBeTruthy();
    expect(within(el).getByText('NAJLEPŠÍ Z 5')).toBeTruthy();
    expect(rows(el)).toEqual([
      ['Mária Kováčová', '7'],
      ['Lucia Szabová', '5'],
    ]);
    expect(el.querySelector('.tv-score-head')?.textContent).toContain('SETY');
    expect(setsOf(el)).toBe('1 : 0');
    expect(within(el).getByText('SET PREBIEHA')).toBeTruthy();
    expect(el.className).toContain('tv-active-session');
  });

  it("DSH-007 AC2 (#1308 AC1): each row reads name, serve dot, SETY, the finished sets' points and the set in play last; no BODY column", () => {
    const games = [{ index: 1, pointsA: 11, pointsB: 0, startedAt: null, endedAt: '2026-12-29T10:08:00.000Z' }];
    const el = card(inPlay({ games }));
    const rowsEl = Array.from(el.querySelectorAll('.tv-player-row'));
    expect(rowsEl.map((r) => [r.querySelector('.tv-row-sets')?.textContent, ...setCells(r)])).toEqual([
      ['1', '11', '7'],
      ['0', '0', '5'],
    ]);
    expect(rowsEl.map((r) => r.querySelector('.tv-row-set-live')?.textContent)).toEqual(['7', '5']);
    expect(rowsEl.map((r) => r.querySelectorAll('.tv-row-set')[1]?.className.includes('tv-row-set-live'))).toEqual([true, true]);
    expect(el.querySelector('.tv-score-head')?.textContent).toBe('SETY12');
    expect(el.textContent).not.toContain('BODY');
    expect(rowsEl.map((r) => r.querySelector('.tv-serve-dot') !== null)).toEqual([true, false]);
    expect(rowsEl.map((r) => r.querySelector('.tv-row-label')?.textContent)).toEqual([
      'Sety 1, 1. set 11, 2. set 7, podáva',
      'Sety 0, 1. set 0, 2. set 5',
    ]);
  });

  it('DSH-007 AC2 (#1308 AC1): the serve dot moves to the live score’s server', () => {
    const el = card(inPlay(), score({ server: 'B' }));
    const rowsEl = Array.from(el.querySelectorAll('.tv-player-row'));
    expect(rowsEl.map((r) => r.querySelector('.tv-serve-dot') !== null)).toEqual([false, true]);
  });

  it('DSH-007 AC2 (#1308 AC5): there is no strip of set chips under the names', () => {
    const el = card(inPlay());
    expect(el.querySelector('.tv-set-history')).toBeNull();
    expect(el.querySelector('.tv-set-chip')).toBeNull();
  });

  it('DSH-007 AC2 (#1308 AC2): before the first set ends there is one column, the set in play', () => {
    const el = card(inPlay({ sets: [0, 0], points: [0, 0], setIndex: 0 }));
    expect(setsOf(el)).toBe('0 : 0');
    expect(Array.from(el.querySelectorAll('.tv-player-row')).map((r) => setCells(r))).toEqual([['0'], ['0']]);
    expect(rows(el)).toEqual([
      ['Mária Kováčová', '0'],
      ['Lucia Szabová', '0'],
    ]);
  });

  it('DSH-007 AC2: a set won moves the sets won and the live score wins over the read', () => {
    const el = card(inPlay(), score({ sets: [2, 0], points: [0, 0], setIndex: 2 }));
    expect(setsOf(el)).toBe('2 : 0');
    expect(rows(el).map((row) => row[1])).toEqual(['0', '0']);
    expect(within(el).getByText('SET PREBIEHA')).toBeTruthy();
  });

  it('DSH-007 AC2: a live score of another match is ignored', () => {
    const el = card(inPlay(), score({ match: 'm-other', sets: [2, 2], points: [10, 10] }));
    expect(setsOf(el)).toBe('1 : 0');
    expect(rows(el).map((row) => row[1])).toEqual(['7', '5']);
  });

  it('DSH-007 AC2: a finished match shows the final sets and that the match is over, no longer highlighted', () => {
    const el = card(inPlay(), score({ sets: [3, 1], points: [11, 8], setIndex: 3 }));
    expect(setsOf(el)).toBe('3 : 1');
    expect(within(el).getByText('ZÁPAS UKONČENÝ')).toBeTruthy();
    expect(within(el).queryByText('SET PREBIEHA')).toBeNull();
    expect(el.className).not.toContain('tv-active-session');
    expect(el.getAttribute('data-state')).toBe('finished');
    // DSH-007 AC2 (#1308 AC4): no serve dot and no highlighted set once the match is over.
    expect(el.querySelector('.tv-serve-dot')).toBeNull();
    expect(el.querySelector('.tv-row-set-live')).toBeNull();
    expect(el.querySelector('.tv-head-live')).toBeNull();
  });

  it('DSH-007 AC2: the sets to win follow the match format', () => {
    const el = card(inPlay({ bestOf: 3 }), score({ sets: [2, 0] }));
    expect(within(el).getByText('NAJLEPŠÍ Z 3')).toBeTruthy();
    expect(within(el).getByText('ZÁPAS UKONČENÝ')).toBeTruthy();
    cleanup();
    const seven = card(inPlay({ bestOf: 7 }), score({ sets: [3, 3] }));
    expect(within(seven).getByText('NAJLEPŠÍ ZO 7')).toBeTruthy();
    expect(within(seven).getByText('SET PREBIEHA')).toBeTruthy();
  });

  it('DSH-007 AC2: TAB-005 AC1: a free table with a called match shows its players as called, with no score', () => {
    const el = card(
      free({ queue: [{ matchId: 'm9', position: 1, called: true, playerA: 'Ján Horváth', playerB: 'Peter Novák' }] }),
    );
    expect(rows(el)).toEqual([
      ['Ján Horváth', null],
      ['Peter Novák', null],
    ]);
    expect(within(el).getByText('VYHLÁSENÝ')).toBeTruthy();
    expect(within(el).queryByText('Stôl je voľný')).toBeNull();
    expect(el.getAttribute('data-state')).toBe('called');
  });

  it('DSH-007 AC2: a queued match that is not called yet leaves the table free', () => {
    const el = card(
      free({ queue: [{ matchId: 'm9', position: 1, called: false, playerA: 'Ján Horváth', playerB: 'Peter Novák' }] }),
    );
    expect(within(el).getByText('Stôl je voľný')).toBeTruthy();
    expect(el.querySelector('.tv-player-name')).toBeNull();
    expect(el.getAttribute('data-state')).toBe('free');
    expect(nextGames(el)).toEqual(['01 Ján Horváth proti Peter Novák']);
  });

  it('DSH-007 AC2: a missing name shows the placeholder', () => {
    const el = card(inPlay({ playerB: null }));
    expect(within(el).getByText('Neurčený hráč')).toBeTruthy();
  });

  it('DSH-007 AC5: PRV-001: no sex or age reaches the card, even when the data carries them', () => {
    const leaky = inPlay();
    Object.assign(leaky.current as object, { sex: 'F', age: 15, birthDate: '2011-03-04' });
    Object.assign(leaky, { queue: [{ matchId: 'm9', position: 1, called: false, playerA: 'Ján Horváth', playerB: 'Peter Novák', sex: 'M', age: 17 }] });
    const el = card(leaky);
    expect(el.textContent ?? '').not.toMatch(/\bF\b|\bM\b|\b15\b|\b17\b|2011|pohlavie|vek\b/i);
  });
});

describe('DSH-007 AC2: SCO-003 AC3: the referee name once the match has started (#358)', () => {
  const footer = (el: HTMLElement) => el.querySelector('.tv-court-footer')?.textContent ?? null;

  it('DSH-007 AC2: SCO-003 AC3: a started match shows the referee’s typed name under the sets', () => {
    const el = card(inPlay({ refereeName: 'Katarína Molnárová' }));
    expect(footer(el)).toBe('ROZHODCA: Katarína Molnárová');
    // The prototype's order: the score rows, then the referee line, then the status.
    const lastRow = Array.from(el.querySelectorAll('.tv-player-row')).at(-1) as HTMLElement;
    expect(lastRow.nextElementSibling?.className).toBe('tv-court-footer');
  });

  it('DSH-007 AC2: a finished match keeps the referee name', () => {
    const el = card(inPlay({ sets: [3, 1], refereeName: 'Martin Tóth' }));
    expect(within(el).getByText('ZÁPAS UKONČENÝ')).toBeTruthy();
    expect(footer(el)).toBe('ROZHODCA: Martin Tóth');
  });

  it('DSH-007 AC2: a started match with no typed name shows the prototype’s dash', () => {
    expect(footer(card(inPlay({ refereeName: null })))).toBe('ROZHODCA: —');
  });

  it('DSH-007 AC2: SCO-003 AC3: before the start no referee line is shown (free and called tables)', () => {
    expect(footer(card(free()))).toBeNull();
    cleanup();
    const called = free({ queue: [{ matchId: 'm5', position: 1, called: true, playerA: 'Ján Varga', playerB: 'Peter Novák' }] });
    const el = card(called);
    expect(el.getAttribute('data-state')).toBe('called');
    expect(footer(el)).toBeNull();
    expect(el.textContent ?? '').not.toContain('ROZHODCA');
  });

  it('DSH-007 AC2: the typed name is shown as text, never as markup', () => {
    const el = card(inPlay({ refereeName: '<b>Zuzana Balážová</b>' }));
    expect(footer(el)).toBe('ROZHODCA: <b>Zuzana Balážová</b>');
    expect(el.querySelector('.tv-court-footer b')).toBeNull();
  });
});

describe('DSH-007 AC2: the next games of the table’s own queue (#357)', () => {
  it('DSH-007 AC2: a live match lists the table’s next games in queue order, at most three', () => {
    const table = inPlay();
    table.queue = [
      queued('m14', 4, 'Katarína Molnárová', 'Ján Varga'),
      queued('m12', 2, 'Ján Horváth', 'Peter Novák'),
      queued('m11', 1, 'Jozef Horváth', 'Martin Tóth'),
      queued('m13', 3, 'Zuzana Balážová', 'Mária Kováčová'),
    ];
    const el = card(table);
    const list = within(el).getByRole('region', { name: 'NASLEDUJÚCE ZÁPASY' });
    expect(within(list).getByText('RAD')).toBeTruthy();
    expect(nextGames(el)).toEqual([
      '01 Jozef Horváth proti Martin Tóth',
      '02 Ján Horváth proti Peter Novák',
      '03 Zuzana Balážová proti Mária Kováčová',
    ]);
    expect(el.textContent).not.toContain('Katarína Molnárová');
  });

  it('DSH-007 AC2: an empty queue says the queue is empty', () => {
    const el = card(inPlay());
    expect(nextGames(el)).toEqual(['Rad je prázdny']);
    cleanup();
    expect(nextGames(card(free()))).toEqual(['Rad je prázdny']);
  });

  it('DSH-007 AC2: a called head is the card’s own match, so the next games start after it', () => {
    const el = card(
      free({ queue: [queued('m9', 1, 'Ján Horváth', 'Peter Novák', true), queued('m10', 2, 'Katarína Molnárová', null)] }),
    );
    expect(rows(el)).toEqual([
      ['Ján Horváth', null],
      ['Peter Novák', null],
    ]);
    expect(nextGames(el)).toEqual(['01 Katarína Molnárová proti Neurčený hráč']);
  });

  it('DSH-007 AC2: an out-of-service table lists no next games', () => {
    const el = card(free({ status: 'out_of_service', queue: [queued('m9', 1, 'Ján Horváth', 'Peter Novák')] }));
    expect(el.querySelector('.tv-card-upnext')).toBeNull();
  });
});

describe('DSH-007 AC2 on the TV screen: live from the table channel, errors handled', () => {
  it('DSH-007 AC2: a score event that wins a set moves the sets and points on the card', async () => {
    const { queryClient } = renderTab(<TvScreen />);
    const el = (await screen.findAllByRole('article'))[0];
    await waitFor(() => expect(setsOf(el)).toBe('1 : 0'));
    act(() => {
      queryClient.setQueryData<LiveTableEntry>(liveKeys.table('t1'), { seq: 4, score: score({ points: [10, 5] }) });
    });
    act(() => {
      queryClient.setQueryData<LiveTableEntry>(liveKeys.table('t1'), {
        seq: 5,
        score: score({ sets: [2, 0], points: [0, 0], setIndex: 2 }),
      });
    });
    await waitFor(() => expect(setsOf(el)).toBe('2 : 0'));
    expect(rows(el).map((row) => row[1])).toEqual(['0', '0']);
  });

  it('DSH-007 AC2: when the tables cannot be read the screen shows the error line instead of cards', async () => {
    tablesGet.mockResolvedValue({ ok: false, json: async () => ({}) } as unknown as Response);
    renderTab(<TvScreen />);
    expect((await screen.findByRole('alert')).textContent).toBe('Stoly sa nepodarilo načítať. Skúšame to znova.');
    expect(screen.queryAllByRole('article')).toHaveLength(0);
  });
});

describe('DSH-007 item 2: the stage line, the group or the playoff round (#1102)', () => {
  const footer = (el: HTMLElement) => Array.from(el.querySelectorAll('.tv-court-footer > span')).map((s) => s.textContent);

  it('DSH-007 item 2: a group match in play shows its group before the referee', () => {
    const el = card(inPlay({ stage: { kind: 'group', groupId: 'g-b', groupName: 'Skupina B' }, refereeName: 'Martin Tóth' }));
    expect(footer(el)).toEqual(['Skupina B', 'ROZHODCA: Martin Tóth']);
  });

  it('DSH-007 item 2, Default: a playoff match shows the round being played; a play-in, a big early round, a decider', () => {
    const cases = [
      [{ kind: 'playoff', round: 'quarter', number: 2 }, 'Štvrťfinále'],
      [{ kind: 'playoff', round: 'semi', number: 3 }, 'Semifinále'],
      [{ kind: 'playoff', round: 'final', number: 4 }, 'Finále'],
      [{ kind: 'playoff', round: 'thirdPlace', number: 4 }, 'O 3. miesto'],
      [{ kind: 'playoff', round: 'eighth', number: 1 }, 'Osemfinále'],
      [{ kind: 'playoff', round: 'playIn', number: 0 }, 'Predkolo'],
      [{ kind: 'playoff', round: 'round', number: 1 }, 'Kolo 1'],
      [{ kind: 'decider' }, 'Rozhodujúci zápas'],
    ] as const;
    // Play-in, an early round of a big bracket and a decider: DSH-007 Default (settled by default, 2026-12-18).
    for (const [stage, text] of cases) {
      const el = card(inPlay({ stage }));
      expect(el.querySelector('.tv-court-stage')?.textContent).toBe(text);
      cleanup();
    }
  });

  it('DSH-007 item 2: each queued game and a called match show their stage line', () => {
    const table = inPlay({ stage: { kind: 'group', groupId: 'g-a', groupName: 'Skupina A' } });
    table.queue = [
      { ...queued('q1', 2, 'Ján Kováč', 'Peter Horváth'), stage: { kind: 'group', groupId: 'g-c', groupName: 'Skupina C' } },
      { ...queued('q2', 3, 'Jozef Novák', 'Martin Tóth'), stage: { kind: 'playoff', round: 'semi', number: 2 } },
    ];
    expect(nextGames(card(table))).toEqual(['01 Ján Kováč proti Peter Horváth Skupina C', '02 Jozef Novák proti Martin Tóth Semifinále']);
    cleanup();
    const called = free({ queue: [{ ...queued('c1', 1, 'Ján Kováč', 'Peter Horváth', true), stage: { kind: 'playoff', round: 'final', number: 3 } }] });
    expect(card(called).querySelector('.tv-court-stage')?.textContent).toBe('Finále');
  });

  it('DSH-007 item 2: a read without a stage line (an older server, or none) shows the card as before', () => {
    const el = card(inPlay({ stage: null, refereeName: 'Martin Tóth' }));
    expect(footer(el)).toEqual(['ROZHODCA: Martin Tóth']);
    expect(el.querySelector('.tv-court-stage')).toBeNull();
  });
});
