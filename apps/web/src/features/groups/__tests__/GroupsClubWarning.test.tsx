// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { GroupsScreen } from '../GroupsScreen';
import { boardClubWarnings, type BoardGroup } from '../groups-model';

// Synthetic names from docs/05-slovak.md; no real player data. Three groups of 4; group A holds 2 club players (over a
// quarter of 4), B and C none.
const member = (playerId: string, name: string, position: number, clubPlayer = false) => ({ playerId, name, position, pinned: false, preAssigned: false, clubPlayer });
const board = (locked = false): BoardGroup[] => [
  {
    id: 'g-a',
    name: 'Skupina A',
    locked,
    pinned: false,
    members: [member('p-peter', 'Peter Novák', 1, true), member('p-jozef', 'Jozef Horváth', 2, true), member('p-maria', 'Mária Kováčová', 3), member('p-martin', 'Martin Tóth', 4)],
  },
  {
    id: 'g-b',
    name: 'Skupina B',
    locked,
    pinned: false,
    members: [member('p-lucia', 'Lucia Hudecová', 1), member('p-tomas', 'Tomáš Blaho', 2), member('p-zuzana', 'Zuzana Balážová', 3), member('p-katarina', 'Katarína Mlynárová', 4)],
  },
  {
    id: 'g-c',
    name: 'Skupina C',
    locked,
    pinned: false,
    members: [member('p-ivan', 'Ivan Kollár', 1), member('p-eva', 'Eva Šimková', 2), member('p-adam', 'Adam Lukáč', 3), member('p-jan', 'Ján Vlček', 4)],
  },
];

const json = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** A fake of the admin divisions routes; the board is read from `groups`. Any other call fails the test. */
function fakeServer(groups: BoardGroup[], stage = 'started') {
  const calls: string[] = [];
  const mock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname + input.search : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    calls.push(`${method} ${url}`);
    const path = url.split('?')[0];
    if (method === 'GET' && path.endsWith('/api/admin/divisions')) return json(200, [{ id: 'div-a', name: 'Muži', stage }]);
    if (method === 'GET' && path.endsWith('/api/admin/divisions/div-a/groups')) return json(200, groups);
    if (method === 'GET' && path.endsWith('/api/admin/divisions/div-a/group-sizes')) return json(200, { playerCount: 12, groupSizes: [4, 4, 4], smallDivisionOptions: [] });
    if (method === 'GET' && path.endsWith('/api/admin/players')) return json(200, { players: [] });
    if (method === 'GET' && path.includes('/api/admin/play/standings')) return json(200, { divisions: [] });
    throw new Error(`unexpected ${method} ${url}`);
  });
  vi.stubGlobal('fetch', mock);
  return { calls };
}

function renderScreen() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <GroupsScreen />
    </QueryClientProvider>,
  );
}

function stageSwap(first: string, second: string) {
  const form = screen.getByRole('form', { name: 'Vymeniť dvoch hráčov' });
  fireEvent.change(within(form).getByLabelText('Prvý hráč'), { target: { value: first } });
  fireEvent.change(within(form).getByLabelText('Druhý hráč'), { target: { value: second } });
  fireEvent.click(within(form).getByRole('button', { name: 'Vymeniť' }));
}

const TITLE = 'Hráči klubu sú viac ako štvrtina skupiny';

describe('ADM-019 AC3: the club-player warning on the groups board after the draw (admin only)', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('ADM-019 AC3: a drawn group with more than a quarter club players is named with its count; the others are not', async () => {
    fakeServer(board());
    renderScreen();
    const warning = await screen.findByTestId('groups-club-warning');
    expect(warning).toHaveTextContent(TITLE);
    const lines = within(warning).getAllByRole('listitem');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toHaveTextContent('Skupina A: 2 hráči klubu');
    expect(warning).not.toHaveTextContent('Skupina B');
  });

  it('ADM-019 AC3: a staged swap that brings the group under the threshold clears the warning before it is saved', async () => {
    const { calls } = fakeServer(board());
    renderScreen();
    await screen.findByTestId('groups-club-warning');
    // Jozef (club, A) for Lucia (B): A and B each hold 1 club player of 4, not over a quarter.
    stageSwap('p-jozef', 'p-lucia');
    expect(await screen.findByTestId('groups-preview')).toBeInTheDocument();
    expect(screen.queryByTestId('groups-club-warning')).not.toBeInTheDocument();
    expect(calls.filter((c) => c.startsWith('POST'))).toHaveLength(0);
  });

  it('ADM-019 AC3: a staged swap that moves the excess into another group names that group instead', async () => {
    fakeServer(board());
    renderScreen();
    await screen.findByTestId('groups-club-warning');
    // Peter (club, A) for Lucia (B), then Jozef (club, A) for Tomáš (B): A holds none, B holds 2 of 4.
    stageSwap('p-peter', 'p-lucia');
    stageSwap('p-jozef', 'p-tomas');
    const warning = await screen.findByTestId('groups-club-warning');
    expect(within(warning).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Skupina B: 2 hráči klubu']);
  });

  it('ADM-019 AC3: the warning never blocks the lock: the lock button stays enabled while it shows', async () => {
    fakeServer(board());
    renderScreen();
    await screen.findByTestId('groups-club-warning');
    expect(screen.getByRole('button', { name: 'Začať zápasy v skupinách' })).toBeEnabled();
  });

  it('ADM-019 AC3: once the groups are locked the warning is gone', async () => {
    fakeServer(board(true), 'group_stage');
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina A' });
    expect(screen.queryByTestId('groups-club-warning')).not.toBeInTheDocument();
    expect(screen.queryByText(TITLE)).not.toBeInTheDocument();
  });
});

describe('ADM-019 AC3: boardClubWarnings on the board model', () => {
  it('ADM-019 AC3: groups are checked by their real size and count; a locked board gives nothing', () => {
    expect(boardClubWarnings(board())).toEqual([{ groupId: 'g-a', name: 'Skupina A', clubCount: 2 }]);
    expect(boardClubWarnings(board(true))).toEqual([]);
    expect(boardClubWarnings([])).toEqual([]);
  });

  it('ADM-019 AC3: a board read without the mark (an older answer) warns about nothing', () => {
    const plain = board().map((g) => ({ ...g, members: g.members.map(({ clubPlayer: _club, ...m }) => m) }));
    expect(boardClubWarnings(plain)).toEqual([]);
  });
});
