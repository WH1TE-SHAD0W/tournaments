// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import type { BoardGroup } from '../groups-model';
import { divisionsShown, groupsSearch, toggleDivision } from '../division-toggles';

// The live hook is replaced: the test calls the reload it was given, as a table event would (DIV-013 item 4).
const live = vi.hoisted(() => ({ reload: null as null | (() => void) }));
vi.mock('../../dashboard/usePublicLive', () => ({
  usePublicLive: (reload: () => void) => {
    live.reload = reload;
    return new Map();
  },
}));

import { GroupsScreen } from '../GroupsScreen';

// Synthetic names from docs/05-slovak.md; no real player data.
const member = (playerId: string, name: string, position: number) => ({ playerId, name, position, pinned: false, preAssigned: false });
const groupsOf: Record<string, BoardGroup[]> = {
  'div-kids': [{ id: 'g-k1', name: 'Skupina A', locked: true, pinned: false, members: [member('p-peter', 'Peter Novák', 1), member('p-jozef', 'Jozef Horváth', 2)] }],
  'div-men': [{ id: 'g-m1', name: 'Skupina B', locked: false, pinned: false, members: [member('p-martin', 'Martin Tóth', 1)] }],
  'div-women': [],
};
// Listed out of order: the screen sorts them as the divisions screen does (by lower age, then sex rule, then name).
const divisions: Array<{ id: string; name: string; stage: string; minAge: number; maxAge: number; sexRule: string; pool?: string }> = [
  { id: 'div-women', name: 'Ženy', stage: 'pool', minAge: 18, maxAge: 99, sexRule: 'female' },
  { id: 'div-men', name: 'Muži', stage: 'started', minAge: 18, maxAge: 99, sexRule: 'male' },
  { id: 'div-kids', name: 'Deti', stage: 'group_stage', minAge: 0, maxAge: 17, sexRule: 'any' },
];

const row = (playerId: string, name: string, position: number, played: number, won: number, points: number) => ({
  position, tied: false, playerId, name, played, won, lost: played - won, points, setsFor: won * 2, setsAgainst: (played - won) * 2, pointsFor: 0, pointsAgainst: 0,
});

const reply = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let standingsReads = 0;
let standingsRows = [row('p-peter', 'Peter Novák', 1, 0, 0, 0), row('p-jozef', 'Jozef Horváth', 2, 0, 0, 0)];
let smallTables: unknown[] = [];

function fakeServer() {
  const m = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    if (method === 'GET' && url.endsWith('/api/admin/divisions')) return reply(200, divisions);
    const read = /\/api\/admin\/divisions\/([^/]+)\/groups$/.exec(url);
    if (method === 'GET' && read) return reply(200, groupsOf[read[1]!] ?? []);
    if (method === 'GET' && url.includes('/api/admin/play/standings')) {
      standingsReads += 1;
      return reply(200, {
        divisions: [{ id: 'div-kids', name: 'Deti', stage: 'group_stage', groups: [{ id: 'g-k1', name: 'Skupina A', standings: standingsRows, smallTables, fixtures: [] }] }],
      });
    }
    throw new Error(`unexpected ${method} ${url}`);
  });
  vi.stubGlobal('fetch', m);
  return m;
}

function renderScreen(props: { selected?: string[]; onSelectedChange?: (ids: string[]) => void } = {}) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <GroupsScreen {...props} />
    </QueryClientProvider>,
  );
}

const toggle = (name: string) => screen.getByRole('button', { name });
const shownDivisions = () => screen.getAllByTestId('groups-division').map((s) => s.querySelector('.groups-division-head h2')?.textContent);

describe('DIV-013 item 1: multi-select division toggles in the tables picker style', () => {
  beforeEach(() => {
    standingsReads = 0;
    fakeServer();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('DIV-013 AC1: one toggle per division in the divisions screen order, the tables picker buttons; no dropdown', async () => {
    renderScreen();
    await screen.findByRole('region', { name: 'Deti' });
    const names = screen.getAllByTestId('division-toggle').map((b) => b.textContent);
    expect(names).toEqual(['Deti', 'Muži', 'Ženy']);
    for (const b of screen.getAllByTestId('division-toggle')) expect(b).toHaveClass('admin-table-pick', 'admin-table-pick-wide');
    expect(screen.queryByRole('combobox', { name: 'Kategória' })).not.toBeInTheDocument();
  });

  it('DIV-013 AC1 Default: the first division with groups is on; a division in the pool is off and cannot be turned on', async () => {
    renderScreen();
    await screen.findByRole('region', { name: 'Deti' });
    expect(toggle('Deti')).toHaveAttribute('aria-pressed', 'true');
    expect(toggle('Deti')).toHaveClass('admin-primary-button');
    expect(toggle('Muži')).toHaveAttribute('aria-pressed', 'false');
    expect(toggle('Ženy')).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(toggle('Ženy'));
    expect(shownDivisions()).toEqual(['Deti']);
  });

  it('DIV-013 AC1, AC2: turning a second division on stacks its groups under its name; turning one off removes it', async () => {
    renderScreen();
    await screen.findByRole('region', { name: 'Deti' });
    fireEvent.click(toggle('Muži'));
    expect(await screen.findByRole('region', { name: 'Skupina B' })).toBeInTheDocument();
    expect(shownDivisions()).toEqual(['Deti', 'Muži']);
    expect(within(screen.getByRole('region', { name: 'Muži' })).getByRole('region', { name: 'Skupina B' })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Deti' })).getByRole('region', { name: 'Skupina A' })).toBeInTheDocument();
    fireEvent.click(toggle('Deti'));
    expect(shownDivisions()).toEqual(['Muži']);
    // The last division on stays on: the page never shows nothing, and the button says so.
    expect(toggle('Muži')).toHaveAttribute('aria-disabled', 'true');
    expect(toggle('Muži')).toHaveAttribute('title', 'Aspoň jedna kategória zostáva zapnutá. Najprv zapnite inú.');
    fireEvent.click(toggle('Muži'));
    expect(shownDivisions()).toEqual(['Muži']);
  });

  it('DIV-013 AC1 Default: the choice comes from and goes to the URL (the route), in the divisions order', async () => {
    const changed = vi.fn();
    renderScreen({ selected: ['div-men'], onSelectedChange: changed });
    await screen.findByRole('region', { name: 'Muži' });
    expect(shownDivisions()).toEqual(['Muži']);
    fireEvent.click(toggle('Deti'));
    expect(changed).toHaveBeenCalledWith(['div-kids', 'div-men']);
  });
});

describe('DIV-013 item 3: the removed controls', () => {
  beforeEach(() => {
    fakeServer();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('DIV-013 AC3, DIV-006 AC4: no Obnoviť, no automatic draw, no small-division card, no pre-assign card and no pin buttons', async () => {
    renderScreen({ selected: ['div-kids', 'div-men'] });
    await screen.findByRole('region', { name: 'Skupina B' });
    expect(screen.queryByRole('button', { name: 'Obnoviť' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Automaticky rozdeliť/ })).not.toBeInTheDocument();
    expect(screen.queryByText('Malá kategória')).not.toBeInTheDocument();
    expect(screen.queryByText('VOPRED PRIRADENÍ HRÁČI')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Pripnúť/ })).not.toBeInTheDocument();
    // Moving stays: by drag and by the move and swap controls (DIV-007).
    expect(within(screen.getByRole('region', { name: 'Muži' })).getByRole('form', { name: 'Presunúť hráča' })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Skupina B' })).getByTestId('group-member')).toHaveAttribute('draggable', 'true');
  });
});

describe('DIV-013 item 4: live standings per group during group_stage', () => {
  beforeEach(() => {
    standingsReads = 0;
    standingsRows = [row('p-peter', 'Peter Novák', 1, 0, 0, 0), row('p-jozef', 'Jozef Horváth', 2, 0, 0, 0)];
    fakeServer();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('DIV-013 AC4: a group_stage division shows each group’s standings: position, played, won, lost, sets and points', async () => {
    renderScreen();
    const table = await screen.findByRole('table', { name: 'Tabuľka skupiny Skupina A' });
    const header = within(table).getAllByRole('columnheader').map((h) => h.textContent);
    expect(header).toEqual(['Por.', 'Hráč', 'Z', 'V', 'P', 'Sety', 'Body v setoch']);
    const rows = within(table).getAllByTestId('standing-row');
    expect(rows.map((r) => within(r).getByRole('rowheader').textContent)).toEqual(['Peter Novák', 'Jozef Horváth']);
  });

  it('DSH-004 AC5: the console columns are Z, V, P with the matches of each player, Z = V + P, and full names for a screen reader', async () => {
    standingsRows = [row('p-peter', 'Peter Novák', 1, 3, 2, 5), row('p-jozef', 'Jozef Horváth', 2, 3, 1, 4)];
    renderScreen();
    const table = await screen.findByRole('table', { name: 'Tabuľka skupiny Skupina A' });
    const headers = within(table).getAllByRole('columnheader').slice(2, 5);
    expect(headers.map((h) => h.getAttribute('aria-label'))).toEqual(['Odohrané zápasy', 'Výhry', 'Prehry']);
    for (const full of ['Odohrané zápasy', 'Výhry', 'Prehry']) {
      expect(within(table).getByRole('columnheader', { name: full })).toHaveAttribute('title', full);
    }
    const [first, second] = within(table).getAllByTestId('standing-row').map((r) => within(r).getAllByRole('cell').map((c) => c.textContent));
    expect(first!.slice(1, 4)).toEqual(['3', '2', '1']);
    expect(second!.slice(1, 4)).toEqual(['3', '1', '2']);
  });

  it('DIV-013 AC4, DSH-004 AC6, REG-008 AC6: the small table of a tie stands under the standings with the same columns and the real names', async () => {
    standingsRows = [row('p-peter', 'Peter Novák', 1, 2, 1, 3), { ...row('p-jozef', 'Jozef Horváth', 2, 2, 1, 3), nickname: 'Žabka' } as never, row('p-jan', 'Ján Vlček', 3, 2, 1, 3)];
    const figures = (playerId: string, setsFor: number, setsAgainst: number) => ({ playerId, played: 2, won: 1, lost: 1, setsFor, setsAgainst, pointsFor: 60, pointsAgainst: 50 });
    smallTables = [{ rows: [figures('p-peter', 5, 3), figures('p-jozef', 4, 4), figures('p-jan', 3, 5)], steps: [{ by: 'sets', playerIds: ['p-peter', 'p-jozef', 'p-jan'] }], after: [] }];
    try {
      renderScreen();
      const small = await screen.findByRole('table', { name: 'Vzájomná tabuľka: Skupina A' });
      const own = screen.getByRole('table', { name: 'Tabuľka skupiny Skupina A' });
      const columns = (table: HTMLElement) => within(table).getAllByRole('columnheader').map((h) => h.textContent);
      expect(columns(small)).toEqual(columns(own));
      expect(within(small).getAllByTestId('small-table-row').map((r) => within(r).getAllByRole('cell').map((c) => c.textContent))).toEqual([
        ['1', '2', '1', '1', '5–3', '60–50'], ['2', '2', '1', '1', '4–4', '60–50'], ['3', '2', '1', '1', '3–5', '60–50'],
      ]);
      expect(within(small).getAllByRole('rowheader')[1]).toHaveTextContent(/Jozef Horváth.*Žabka/);
      expect(screen.getByText('Rozhodol rozdiel setov: Peter Novák +2, Jozef Horváth · Žabka 0, Ján Vlček −2.')).toBeInTheDocument();
    } finally {
      smallTables = [];
    }
  });

  it('DIV-013 AC4: a division before group_stage shows its members, not standings', async () => {
    renderScreen({ selected: ['div-men'] });
    await screen.findByRole('region', { name: 'Skupina B' });
    expect(screen.queryByTestId('group-standings')).not.toBeInTheDocument();
    expect(standingsReads).toBe(0);
  });

  it('DIV-013 AC4: a live event reads the standings again and the table updates without a reload', async () => {
    renderScreen();
    await screen.findByRole('table', { name: 'Tabuľka skupiny Skupina A' });
    const before = standingsReads;
    // Jozef wins the match: the server ranks him first now.
    standingsRows = [{ ...row('p-jozef', 'Jozef Horváth', 1, 1, 1, 2), pointsFor: 22, pointsAgainst: 10 }, row('p-peter', 'Peter Novák', 2, 1, 0, 1)];
    act(() => live.reload?.());
    await waitFor(() => expect(standingsReads).toBeGreaterThan(before));
    await waitFor(() => {
      const rows = within(screen.getByRole('table', { name: 'Tabuľka skupiny Skupina A' })).getAllByTestId('standing-row');
      expect(rows.map((r) => within(r).getByRole('rowheader').textContent)).toEqual(['Jozef Horváth', 'Peter Novák']);
      expect(within(rows[0]!).getAllByRole('cell').map((c) => c.textContent)).toEqual(['1', '1', '1', '0', '2–0', '22–10']);
    });
  });
});

describe('DIV-013 Defaults: the toggle model', () => {
  const list = [
    { id: 'a', stage: 'pool' as const },
    { id: 'b', stage: 'started' as const },
    { id: 'c', stage: 'group_stage' as const },
  ];

  it('DIV-013 AC1 Default: no choice (or a stale one) shows the first division with groups', () => {
    expect(divisionsShown(list, []).map((d) => d.id)).toEqual(['b']);
    expect(divisionsShown(list, ['a', 'gone']).map((d) => d.id)).toEqual(['b']);
    expect(divisionsShown(list, ['c', 'b']).map((d) => d.id)).toEqual(['b', 'c']);
    expect(divisionsShown([{ id: 'a', stage: 'pool' as const }], [])).toEqual([]);
  });

  it('DIV-013 AC1: pressing toggles in the divisions order, refuses a pool division and keeps the last one on', () => {
    expect(toggleDivision(list, ['b'], 'c')).toEqual(['b', 'c']);
    expect(toggleDivision(list, ['b', 'c'], 'b')).toEqual(['c']);
    expect(toggleDivision(list, ['c'], 'c')).toBeNull();
    expect(toggleDivision(list, ['b'], 'a')).toBeNull();
  });

  it('DIV-013 AC1 Default: the URL query keeps only well-formed ids; the older ?division= opens one', () => {
    expect(groupsSearch({ divisions: 'b,c' })).toEqual({ divisions: 'b,c' });
    expect(groupsSearch({ divisions: 'b,<x>' })).toEqual({ divisions: 'b' });
    expect(groupsSearch({ division: 'c' })).toEqual({ divisions: 'c' });
    expect(groupsSearch({})).toEqual({});
  });
});

describe('DIV-013 item 5: the toggles list the categories of both pools', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('DIV-013 AC5, DIV-015 AC8: the normal ones first, then the SSTZ ones named "SSTZ · …", also over their board', async () => {
    fakeServer();
    divisions.push({ id: 'div-sstz', name: 'Deti', stage: 'started', minAge: 0, maxAge: 17, sexRule: 'any', pool: 'sstz' });
    try {
      renderScreen({ selected: ['div-sstz'] });
      await screen.findByRole('region', { name: 'SSTZ · Deti' });
      expect(screen.getAllByTestId('division-toggle').map((b) => b.textContent)).toEqual(['Deti', 'Muži', 'Ženy', 'SSTZ · Deti']);
      expect(shownDivisions()).toEqual(['SSTZ · Deti']);
    } finally {
      divisions.pop();
    }
  });
});
