// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { liveKeys } from '@/lib/live';
import { GroupsTab } from '../GroupsTab';
import { fixture, okJson, renderTab } from './tab-helpers';
import '@/lib/i18n';

const standingsGet = vi.fn();
const tablesGet = vi.fn();

vi.mock('@/lib/api', () => ({
  api: {
    api: {
      public: {
        standings: { $get: (...args: unknown[]) => standingsGet(...args) },
        tables: { $get: (...args: unknown[]) => tablesGet(...args) },
      },
    },
  },
}));

function row(position: number, playerId: string, name: string, over: Record<string, unknown> = {}) {
  return {
    position,
    tied: false,
    playerId,
    name,
    played: 2,
    won: 3 - position,
    lost: position - 1,
    points: 5 - position,
    setsFor: 4 - position,
    setsAgainst: position,
    pointsFor: 60,
    pointsAgainst: 50,
    ...over,
  };
}

const NO_LINE = { mode: 'per_group', count: 2, status: 'none', qualified: [], tied: [] };

function standings(fixtures: unknown[] = [fixture()], extraRow: Record<string, unknown> = {}, qualifiers: Record<string, unknown> = NO_LINE) {
  return okJson({
    divisions: [
      {
        id: 'd1',
        name: 'Ženy',
        stage: 'group_stage',
        qualifiers,
        groups: [
          {
            id: 'g1',
            name: 'Skupina A',
            standings: [
              row(1, 'p1', 'Mária Kováčová', extraRow),
              row(2, 'p2', 'Lucia Szabová'),
              row(3, 'p3', 'Zuzana Balážová'),
            ],
            fixtures,
          },
        ],
      },
      {
        id: 'd2',
        name: 'Muži 18–35',
        stage: 'group_stage',
        qualifiers: NO_LINE,
        groups: [{ id: 'g2', name: 'Skupina A', standings: [row(1, 'p4', 'Peter Novák')], fixtures: [] }],
      },
    ],
  });
}

beforeEach(() => {
  standingsGet.mockReset().mockResolvedValue(standings());
  tablesGet.mockReset().mockResolvedValue(okJson({ tables: [{ id: 't1' }] }));
});

afterEach(() => {
  cleanup();
});

describe('DSH-004 AC1: standings and fixtures for each group of each division', () => {
  it('DSH-004 AC1: one card per group of every division, with the division and the group name', async () => {
    renderTab(<GroupsTab />);
    const cards = await screen.findAllByRole('article');
    expect(cards).toHaveLength(2);
    expect(within(cards[0]!).getByText('Ženy')).toBeTruthy();
    expect(within(cards[0]!).getByRole('heading', { name: 'Skupina A' })).toBeTruthy();
    expect(within(cards[1]!).getByText('Muži 18–35')).toBeTruthy();
    expect(within(cards[1]!).getByText('Peter Novák')).toBeTruthy();
  });

  it('DSH-004 AC1: the standings keep the server order (RUL-008) with position, matches, sets and points (RUL-007)', async () => {
    renderTab(<GroupsTab />);
    const table = await screen.findByRole('table', { name: 'Tabuľka: Ženy, Skupina A' });
    const rows = within(table).getAllByRole('row');
    expect(rows.map((r) => r.textContent)).toEqual([
      'HRÁČZVPSETYBODY V SETOCH',
      '1Mária Kováčová2203–160–50',
      '2Lucia Szabová2112–260–50',
      '3Zuzana Balážová2021–360–50',
    ]);
  });

  it('DSH-004 AC1: tied players show the shared position the server gives them', async () => {
    standingsGet.mockResolvedValue(standings([fixture()], { position: 1, tied: true }));
    renderTab(<GroupsTab />);
    const table = await screen.findByRole('table', { name: 'Tabuľka: Ženy, Skupina A' });
    expect(within(table).getAllByRole('row')[1]!.textContent).toBe('1Mária Kováčová2203–160–50');
  });

  it('DSH-004 AC5: the columns are Z, V, P in this order, Z = V + P, and a screen reader hears the full names', async () => {
    renderTab(<GroupsTab />);
    const table = await screen.findByRole('table', { name: 'Tabuľka: Ženy, Skupina A' });
    const headers = within(table).getAllByRole('columnheader');
    expect(headers.map((h) => h.textContent)).toEqual(['HRÁČ', 'Z', 'V', 'P', 'SETY', 'BODY V SETOCH']);
    expect(headers.slice(1, 4).map((h) => h.getAttribute('aria-label'))).toEqual(['Odohrané zápasy', 'Výhry', 'Prehry']);
    for (const full of ['Odohrané zápasy', 'Výhry', 'Prehry']) {
      expect(within(table).getByRole('columnheader', { name: full }).getAttribute('title')).toBe(full);
    }
    for (const r of within(table).getAllByRole('row').slice(1)) {
      const [, z, v, p] = within(r).getAllByRole('cell').map((c) => Number(c.textContent));
      expect(z).toBe(v! + p!);
    }
  });

  it('DSH-004 AC1: the fixtures of a group are listed with their results, and the progress counts played matches', async () => {
    standingsGet.mockResolvedValue(
      standings([
        fixture({ id: 'f1', status: 'completed', sets: [{ pointsA: 11, pointsB: 4 }, { pointsA: 11, pointsB: 6 }], winnerId: 'p1' }),
        fixture({ id: 'f2', status: 'scheduled', playerA: { id: 'p2', name: 'Lucia Szabová' }, playerB: { id: 'p3', name: 'Zuzana Balážová' } }),
        fixture({ id: 'f3', status: 'cancelled' }),
      ]),
    );
    const { container } = renderTab(<GroupsTab />);
    await screen.findByText('ZÁPASY SKUPINY', { selector: '[data-group-id="g1"] .eyebrow' });
    const card = container.querySelector('[data-group-id="g1"]') as HTMLElement;
    expect(card.querySelectorAll('.match-row')).toHaveLength(3);
    expect(within(card).getByText('KONEČNÝ VÝSLEDOK')).toBeTruthy();
    expect(within(card).getByText('1 / 2 zápasov')).toBeTruthy();
    const empty = container.querySelector('[data-group-id="g2"]') as HTMLElement;
    expect(within(empty).getByText('Zápasy skupiny ešte nie sú určené.')).toBeTruthy();
  });

  it('DSH-004 AC1: no locked group yet shows the empty state (DSH-004 Default)', async () => {
    standingsGet.mockResolvedValue(okJson({ divisions: [{ id: 'd1', name: 'Ženy', stage: 'started', groups: [] }] }));
    renderTab(<GroupsTab />);
    expect(await screen.findByText('Žiadne skupiny')).toBeTruthy();
    expect(screen.getByText('Skupiny sa zobrazia, keď sa začnú zápasy.')).toBeTruthy();
  });

  it('DSH-004 AC1: while the standings load it says so', () => {
    standingsGet.mockReturnValue(new Promise(() => undefined));
    renderTab(<GroupsTab />);
    expect(screen.getByRole('status').textContent).toBe('Načítavame skupiny…');
  });

  it('DSH-004 AC1: a failed load is an error with a retry, never an empty list', async () => {
    standingsGet.mockRejectedValueOnce(new Error('down'));
    renderTab(<GroupsTab />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Skupiny sa nepodarilo načítať.');
    expect(screen.queryByText('Žiadne skupiny')).toBeNull();
    fireEvent.click(within(alert).getByRole('button', { name: 'Skúsiť znova' }));
    expect(await screen.findByRole('table', { name: 'Tabuľka: Ženy, Skupina A' })).toBeTruthy();
  });
});

describe('DSH-001 AC2: the Groups tab updates live', () => {
  it('DSH-001 AC2: a standings refresh (the live key) reads the standings again and shows the new order', async () => {
    const { queryClient } = renderTab(<GroupsTab />);
    await screen.findByRole('table', { name: 'Tabuľka: Ženy, Skupina A' });
    standingsGet.mockResolvedValue(
      okJson({
        divisions: [
          {
            id: 'd1',
            name: 'Ženy',
            stage: 'group_stage',
            qualifiers: NO_LINE,
            groups: [{ id: 'g1', name: 'Skupina A', standings: [row(1, 'p2', 'Lucia Szabová'), row(2, 'p1', 'Mária Kováčová')], fixtures: [] }],
          },
        ],
      }),
    );
    // what refreshTargets does for a `standings` event (lib/live/keys.ts)
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: liveKeys.standings() });
    });
    const table = await screen.findByRole('table', { name: 'Tabuľka: Ženy, Skupina A' });
    await waitFor(() => expect(within(table).getAllByRole('row')[1]!.textContent).toContain('Lucia Szabová'));
  });

  it('DSH-001 AC2: a score tap moves the points of a fixture in play', async () => {
    standingsGet.mockResolvedValue(standings([fixture({ id: 'f1', status: 'in_play' })]));
    const { queryClient, live } = renderTab(<GroupsTab />);
    await screen.findByText('PRÁVE SA HRÁ');
    await waitFor(() => expect(live.watched.at(-1)).toEqual(['t1']));
    act(() =>
      queryClient.setQueryData(liveKeys.table('t1'), {
        seq: 3,
        score: { match: 'f1', sets: [0, 0], points: [7, 5], server: 'B', setIndex: 0, timeoutEndsAt: null },
      }),
    );
    await waitFor(() => expect(document.querySelector('[data-match-id="f1"] .current-game')?.textContent).toBe('7'));
  });
});

describe('DSH-001 AC3 / PRV-001: the Groups tab shows names and never age or sex', () => {
  it('DSH-001 AC3: fields the public standings must not carry never reach the screen', async () => {
    standingsGet.mockResolvedValue(standings([fixture()], { age: 15, sex: 'F', birthYear: 2011, email: 'x@example.test' }));
    const { container } = renderTab(<GroupsTab />);
    await screen.findAllByText('Mária Kováčová');
    const cards = [...container.querySelectorAll('.group-card')].map((c) => c.textContent).join(' ');
    expect(cards).not.toMatch(/15|2011|example\.test|vek\b|pohlavie|rokov/i);
    // no element holds a bare sex value
    const leaves = [...container.querySelectorAll('.group-card *')].filter((el) => el.children.length === 0);
    expect(leaves.map((el) => el.textContent?.trim())).not.toContain('F');
  });
});

describe('DSH-004 AC2 / BRK-002 item 2: the qualifying places and the cut line', () => {
  const card = async () => (await screen.findAllByRole('article'))[0]!;
  const rowOf = (el: HTMLElement, name: string) => within(within(el).getByRole('table')).getByText(name).closest('[role="row"]') as HTMLElement;

  it('DSH-004 AC2: players who go through are marked POSTUPUJE in green, with the line after the last of them', async () => {
    standingsGet.mockResolvedValue(standings([fixture()], {}, { mode: 'per_group', count: 2, status: 'final', qualified: ['p1', 'p2'], tied: [] }));
    renderTab(<GroupsTab />);
    const el = await card();
    expect(within(el).getByText('2 postupujúci')).toBeTruthy();
    const [first, second, third] = ['Mária Kováčová', 'Lucia Szabová', 'Zuzana Balážová'].map((n) => rowOf(el, n));
    expect(first!.className).toContain('standings-advancing');
    expect(within(first!).getByText('POSTUPUJE')).toBeTruthy();
    expect(second!.className).toContain('standings-advancing');
    expect(second!.className).toContain('standings-cut');
    expect(first!.className).not.toContain('standings-cut');
    expect(third!.className).not.toContain('standings-advancing');
    expect(within(third!).queryByText('POSTUPUJE')).toBeNull();
    expect(within(el).queryByText('PRIEBEŽNE')).toBeNull();
  });

  it('DSH-004 AC2: with a total for the division the label says so, and a line still running is marked provisional', async () => {
    standingsGet.mockResolvedValue(standings([fixture()], {}, { mode: 'total', count: 8, status: 'provisional', qualified: ['p1'], tied: [] }));
    renderTab(<GroupsTab />);
    const el = await card();
    expect(within(el).getByText(/8 postupujúcich z kategórie/)).toBeTruthy();
    expect(within(el).getByText('PRIEBEŽNE')).toBeTruthy();
    expect(rowOf(el, 'Mária Kováčová').className).toContain('standings-cut');
  });

  it('BRK-002 item 2 / BRK-003: a tie for the last spot is orange, the line goes below the tied block, and its mark explains the wait', async () => {
    standingsGet.mockResolvedValue(standings([fixture()], { position: 1, tied: true }, { mode: 'total', count: 1, status: 'tie', qualified: [], tied: ['p1', 'p2'] }));
    renderTab(<GroupsTab />);
    const el = await card();
    const first = rowOf(el, 'Mária Kováčová');
    const second = rowOf(el, 'Lucia Szabová');
    expect(first.className).toContain('standings-tied');
    expect(second.className).toContain('standings-tied');
    expect(first.className).not.toContain('standings-cut');
    expect(second.className).toContain('standings-cut-tie');
    expect(rowOf(el, 'Zuzana Balážová').className).not.toContain('standings-tied');
    expect(within(el).queryByRole('dialog')).toBeNull();
    fireEvent.click(within(second).getByRole('button', { name: 'REMÍZA' }));
    const dialog = within(el).getByRole('dialog', { name: 'Remíza o postupové miesto' });
    expect(dialog.textContent).toContain('Rozhodnú organizátori');
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Zavrieť' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(within(el).queryByRole('dialog')).toBeNull();
  });

  it('DSH-004 AC2: with no line from the server (no rule or nothing to compute) nothing is marked', async () => {
    renderTab(<GroupsTab />);
    const el = await card();
    expect(el.querySelector('.standings-advancing, .standings-tied, .standings-cut')).toBeNull();
    expect(within(el).queryByText(/postupujúci/)).toBeNull();
  });

  it('DSH-001 AC2 / BRK-002 item 2: a settled tie moves the line live, after a standings refresh', async () => {
    standingsGet.mockResolvedValue(standings([fixture()], {}, { mode: 'total', count: 2, status: 'tie', qualified: ['p1'], tied: ['p2', 'p3'] }));
    const { queryClient } = renderTab(<GroupsTab />);
    const el = await card();
    expect(rowOf(el, 'Lucia Szabová').className).toContain('standings-tied');
    standingsGet.mockResolvedValue(standings([fixture()], {}, { mode: 'total', count: 2, status: 'final', qualified: ['p1', 'p2'], tied: [] }));
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: liveKeys.standings() });
    });
    await waitFor(() => expect(rowOf(el, 'Lucia Szabová').className).toContain('standings-cut'));
    expect(rowOf(el, 'Zuzana Balážová').className).not.toContain('standings-tied');
  });
});

describe('DSH-004 AC6: the small tables that decided a tie', () => {
  const figures = (playerId: string, sets: [number, number], points: [number, number], won = 1) => ({
    playerId, played: 2, won, lost: 2 - won, setsFor: sets[0], setsAgainst: sets[1], pointsFor: points[0], pointsAgainst: points[1],
  });
  /** The first group's card with these small tables. */
  async function cardWith(smallTables: unknown[]) {
    const body = (await (standings() as unknown as { json: () => Promise<unknown> }).json()) as { divisions: Array<{ groups: Array<Record<string, unknown>> }> };
    body.divisions[0]!.groups[0]!.smallTables = smallTables;
    standingsGet.mockResolvedValue(okJson(body));
    renderTab(<GroupsTab />);
    return (await screen.findAllByRole('article'))[0]!;
  }
  // The figures of #1650's example.
  const EXAMPLE = {
    rows: [figures('p3', [3, 4], [47, 59]), figures('p1', [5, 3], [72, 63]), figures('p2', [4, 5], [78, 75])],
    steps: [{ by: 'sets', playerIds: ['p1', 'p2', 'p3'] }, { by: 'points', playerIds: ['p2', 'p3'] }],
    after: [],
  };
  const lines = (card: HTMLElement) => [...card.querySelectorAll('.small-tables-line')].map((p) => p.textContent);

  it('DSH-004 AC6, AC5: under the group table, a table with the same columns in the group’s order and a line with each player’s figure', async () => {
    const card = await cardWith([EXAMPLE]);
    expect(within(card).getByRole('heading', { name: 'Vzájomná tabuľka' })).toBeTruthy();
    const [own, small] = within(card).getAllByRole('table') as [HTMLElement, HTMLElement];
    expect(small.getAttribute('aria-label')).toBe('Vzájomná tabuľka: Ženy, Skupina A');
    const columns = (table: HTMLElement) => within(table).getAllByRole('columnheader').map((h) => h.textContent);
    expect(columns(small)).toEqual(columns(own));
    expect(within(small).getAllByRole('row').slice(1).map((r) => r.textContent)).toEqual([
      '1Mária Kováčová2115–372–63',
      '2Lucia Szabová2114–578–75',
      '3Zuzana Balážová2113–447–59',
    ]);
    expect(lines(card)).toEqual([
      'Rozhodol rozdiel setov: Mária Kováčová +2, Lucia Szabová −1, Zuzana Balážová −1. Rozhodol rozdiel bodov v setoch: Lucia Szabová +3, Zuzana Balážová −12.',
    ]);
  });

  it('DSH-004 AC6: a second table follows the first, and wins are named with their count', async () => {
    const card = await cardWith([
      { ...EXAMPLE, steps: [{ by: 'wins', playerIds: ['p1', 'p2', 'p3'] }], rows: [figures('p1', [4, 0], [44, 20], 2), figures('p2', [2, 2], [30, 30]), figures('p3', [0, 4], [20, 44], 0)] },
      { ...EXAMPLE, steps: [], after: ['group_matches'] },
    ]);
    expect(within(card).getAllByRole('table')).toHaveLength(3);
    expect(lines(card)).toEqual([
      'Rozhodol počet výhier: Mária Kováčová 2, Lucia Szabová 1, Zuzana Balážová 0.',
      'Vzájomná tabuľka nerozhodla, rozhodli všetky zápasy skupiny.',
    ]);
  });

  it('DSH-004 AC6: two players left level get one line with their match and no table', async () => {
    const pair = { rows: [figures('p3', [1, 3], [35, 40], 0), figures('p2', [3, 1], [40, 35])], steps: [{ by: 'wins', playerIds: ['p2', 'p3'] }], after: [] };
    const card = await cardWith([pair]);
    expect(within(card).getAllByRole('table')).toHaveLength(1);
    expect(lines(card)).toEqual(['Rozhodol vzájomný zápas: Lucia Szabová – Zuzana Balážová 3–1.']);
    cleanup();
    expect(lines(await cardWith([{ ...pair, steps: [], after: ['group_matches'] }]))).toEqual([
      'Lucia Szabová – Zuzana Balážová: Vzájomná tabuľka nerozhodla, rozhodli všetky zápasy skupiny.',
    ]);
  });

  it.each([
    [['organiser'], 'Zhoda, rozhodne organizátor.'],
    [['organiser_decided'], 'Zhoda, rozhodol organizátor.'],
    [['eligible'], 'Zhoda, o postupe rozhodli zápasy hráčov, ktorí môžu postúpiť.'],
    [['group_matches', 'shared'], 'Vzájomná tabuľka nerozhodla, rozhodli všetky zápasy skupiny. Zhoda, hráči sa delia o miesto.'],
  ])('DSH-004 AC6, RUL-010 AC5: a table that separates nobody says what comes after it: %j', async (after, line) => {
    expect(lines(await cardWith([{ ...EXAMPLE, steps: [], after }]))).toEqual([line]);
  });

  it('DSH-004 AC6: no tie, or an answer without the field, shows nothing under the table', async () => {
    const card = await cardWith([]);
    expect(within(card).getAllByRole('table')).toHaveLength(1);
    expect(card.querySelector('.small-tables')).toBeNull();
    expect(screen.getAllByRole('article')[1]!.querySelector('.small-tables')).toBeNull();
  });
});
