// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { GroupsScreen } from '../GroupsScreen';
import type { BoardGroup } from '../groups-model';

interface Fake {
  groups: BoardGroup[];
  /** Groups per division id; a division not listed here answers `groups`. */
  groupsByDivision?: Record<string, BoardGroup[]>;
  divisions: Array<{ id: string; name: string; stage?: string }>;
  /** The public standings read (its locked groups with their fixtures), answered for the schedule panel. */
  standings?: unknown;
  calls: Array<{ method: string; url: string; body?: unknown }>;
  mutate?: (method: string, url: string, body: unknown) => Response | null | Promise<Response>;
}

const reply = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// Synthetic names from docs/05-slovak.md; no real player data.
const base = (): BoardGroup[] => [
  {
    id: 'g-1',
    name: 'Skupina 1',
    locked: false,
    pinned: false,
    members: [
      { playerId: 'p-peter', name: 'Peter Novák', position: 1, pinned: false, preAssigned: false },
      { playerId: 'p-jozef', name: 'Jozef Horváth', position: 2, pinned: true, preAssigned: false },
    ],
  },
  {
    id: 'g-2',
    name: 'Skupina 2',
    locked: false,
    pinned: false,
    members: [{ playerId: 'p-maria', name: 'Mária Kováčová', position: 1, pinned: false, preAssigned: false }],
  },
  {
    id: 'g-3',
    name: 'Skupina 3',
    locked: true,
    pinned: false,
    members: [{ playerId: 'p-martin', name: 'Martin Tóth', position: 1, pinned: false, preAssigned: false }],
  },
];

function fakeServer(fake: Fake) {
  const m = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    fake.calls.push({ method, url, body });
    if (method === 'GET' && url.endsWith('/api/admin/divisions')) return reply(200, fake.divisions);
    const read = /\/api\/admin\/divisions\/([^/]+)\/groups$/.exec(url);
    if (method === 'GET' && read) return reply(200, fake.groupsByDivision?.[read[1]] ?? fake.groups);
    if (method === 'GET' && url.includes('/api/public/standings')) return reply(200, fake.standings ?? { divisions: [] });
    const custom = await fake.mutate?.(method, url, body);
    if (custom) return custom;
    throw new Error(`unexpected ${method} ${url}`);
  });
  vi.stubGlobal('fetch', m);
  return m;
}

function renderScreen() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <GroupsScreen />
    </QueryClientProvider>,
  );
}

const card = (name: string) => screen.getByRole('region', { name });
const moveRequests = (fake: Fake) => fake.calls.filter((c) => c.method === 'POST' && c.url === '/api/admin/divisions/move');
const swapRequests = (fake: Fake) => fake.calls.filter((c) => c.method === 'POST' && c.url === '/api/admin/divisions/swap');

/** A DataTransfer stand-in: drag events carry the player id in `text/plain`. */
function dataTransfer() {
  let value = '';
  return {
    effectAllowed: '',
    setData(_type: string, v: string) {
      value = v;
    },
    getData() {
      return value;
    },
  };
}

describe('DIV-007 AC1: the admin groups board', () => {
  let fake: Fake;

  beforeEach(() => {
    fake = { groups: base(), divisions: [{ id: 'div-a', name: 'Muži' }], calls: [] };
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('DIV-007 AC1: shows every group of the chosen division with its members by position, and a locked group as locked', async () => {
    fakeServer(fake);
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina 1' });
    const names = within(card('Skupina 1')).getAllByTestId('group-member').map((li) => li.textContent);
    expect(names[0]).toContain('Peter Novák');
    expect(names[1]).toContain('Jozef Horváth');
    expect(within(card('Skupina 3')).getByText('ZAMKNUTÁ')).toBeInTheDocument();
    expect(within(card('Skupina 3')).getByTestId('group-member')).toHaveAttribute('draggable', 'false');
  });

  it('DIV-007 AC1: a tap move sends the player and the target group to the server, then reads the groups again', async () => {
    fakeServer(fake);
    fake.mutate = (method, url) => {
      if (method === 'POST' && url === '/api/admin/divisions/move') {
        fake.groups = fake.groups.map((g) =>
          g.id === 'g-1'
            ? { ...g, members: g.members.filter((m) => m.playerId !== 'p-peter') }
            : g.id === 'g-2'
              ? { ...g, members: [...g.members, { playerId: 'p-peter', name: 'Peter Novák', position: 2, pinned: false, preAssigned: false }] }
              : g,
        );
        return reply(200, { success: true });
      }
      return null;
    };
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina 1' });
    const moveForm = screen.getByRole('form', { name: 'Presunúť hráča' });
    fireEvent.change(within(moveForm).getByLabelText('Hráč na presun'), { target: { value: 'p-peter' } });
    fireEvent.change(within(moveForm).getByLabelText('Cieľová skupina'), { target: { value: 'g-2' } });
    fireEvent.click(within(moveForm).getByRole('button', { name: 'Presunúť' }));
    // The change is only staged until the admin saves it (DIV-007 AC3): the preview shows it, nothing is sent yet.
    expect(moveRequests(fake)).toHaveLength(0);
    expect(within(card('Skupina 2')).getAllByTestId('group-member')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Uložiť zmeny' }));
    await waitFor(() => expect(moveRequests(fake)).toHaveLength(1));
    expect(moveRequests(fake)[0]?.body).toEqual({ playerId: 'p-peter', targetGroupId: 'g-2' });
    await waitFor(() => expect(within(card('Skupina 2')).getAllByTestId('group-member')).toHaveLength(2));
    expect(screen.getByRole('status')).toHaveTextContent('Zmena je uložená.');
  });

  it('DIV-007 AC1: a tap swap sends both players to the server', async () => {
    fakeServer(fake);
    fake.mutate = (method, url) => (method === 'POST' && url === '/api/admin/divisions/swap' ? reply(200, { success: true }) : null);
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina 1' });
    const swapForm = screen.getByRole('form', { name: 'Vymeniť dvoch hráčov' });
    const swapButton = within(swapForm).getByRole('button', { name: 'Vymeniť' });
    expect(swapButton).toBeDisabled();
    fireEvent.change(within(swapForm).getByLabelText('Prvý hráč'), { target: { value: 'p-peter' } });
    // Same group: still refused by the board.
    fireEvent.change(within(swapForm).getByLabelText('Druhý hráč'), { target: { value: 'p-jozef' } });
    expect(swapButton).toBeDisabled();
    fireEvent.change(within(swapForm).getByLabelText('Druhý hráč'), { target: { value: 'p-maria' } });
    expect(swapButton).toBeEnabled();
    fireEvent.click(swapButton);
    expect(swapRequests(fake)).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Uložiť zmeny' }));
    await waitFor(() => expect(swapRequests(fake)[0]?.body).toEqual({ player1Id: 'p-peter', player2Id: 'p-maria' }));
  });

  it('DIV-007 AC1: a player dropped on another group card moves there; a player dropped on another player swaps', async () => {
    fakeServer(fake);
    fake.mutate = () => reply(200, { success: true });
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina 1' });
    const peter = within(card('Skupina 1')).getAllByTestId('group-member')[0];
    const dt = dataTransfer();
    fireEvent.dragStart(peter, { dataTransfer: dt });
    fireEvent.drop(card('Skupina 2'), { dataTransfer: dt });
    fireEvent.click(screen.getByRole('button', { name: 'Uložiť zmeny' }));
    await waitFor(() => expect(moveRequests(fake)[0]?.body).toEqual({ playerId: 'p-peter', targetGroupId: 'g-2' }));

    // The board was read again after the save, so the row is a new element: take it again.
    const dt2 = dataTransfer();
    fireEvent.dragStart(within(card('Skupina 1')).getAllByTestId('group-member')[0], { dataTransfer: dt2 });
    fireEvent.drop(within(card('Skupina 2')).getByTestId('group-member'), { dataTransfer: dt2 });
    fireEvent.click(screen.getByRole('button', { name: 'Uložiť zmeny' }));
    await waitFor(() => expect(swapRequests(fake)[0]?.body).toEqual({ player1Id: 'p-peter', player2Id: 'p-maria' }));
  });

  it('DIV-007 AC1: a drop on oneself, on the same group or on a locked card is not accepted and sends nothing', async () => {
    fakeServer(fake);
    fake.mutate = () => reply(200, { success: true });
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina 1' });
    const [peter, jozef] = within(card('Skupina 1')).getAllByTestId('group-member');
    const dt = dataTransfer();
    fireEvent.dragStart(peter, { dataTransfer: dt });
    // Over its own row: the drop is not prevented, so the browser does not accept it.
    expect(fireEvent.dragOver(peter, { dataTransfer: dt })).toBe(true);
    fireEvent.drop(peter, { dataTransfer: dt });
    // Over its own card (same group): no move is offered.
    expect(fireEvent.dragOver(card('Skupina 1'), { dataTransfer: dt })).toBe(true);
    fireEvent.drop(card('Skupina 1'), { dataTransfer: dt });
    // Over a row in the same group: no swap is offered either.
    expect(fireEvent.dragOver(jozef, { dataTransfer: dt })).toBe(true);
    fireEvent.drop(jozef, { dataTransfer: dt });
    // Over a locked card: no move is offered.
    expect(fireEvent.dragOver(card('Skupina 3'), { dataTransfer: dt })).toBe(true);
    fireEvent.drop(card('Skupina 3'), { dataTransfer: dt });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(moveRequests(fake)).toHaveLength(0);
    expect(swapRequests(fake)).toHaveLength(0);
  });

  it('DIV-007 AC1: a drag shows a card highlight only for a move, a row highlight only for a swap, and nothing after it ends', async () => {
    fakeServer(fake);
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina 1' });
    const peter = within(card('Skupina 1')).getAllByTestId('group-member')[0];
    const maria = within(card('Skupina 2')).getByTestId('group-member');
    const dt = dataTransfer();
    fireEvent.dragStart(peter, { dataTransfer: dt });

    // Card only: over the header of another group.
    fireEvent.dragOver(within(card('Skupina 2')).getByRole('heading', { name: 'Skupina 2' }), { dataTransfer: dt });
    expect(card('Skupina 2')).toHaveClass('admin-drop-ready');
    expect(maria).not.toHaveClass('groups-swap-target');

    // Row only: the pointer moves onto a player row; the card highlight must go with it.
    fireEvent.dragOver(maria, { dataTransfer: dt });
    expect(maria).toHaveClass('groups-swap-target');
    expect(card('Skupina 2')).not.toHaveClass('admin-drop-ready');

    // Nothing after the drag ends.
    fireEvent.dragEnd(peter, { dataTransfer: dt });
    expect(maria).not.toHaveClass('groups-swap-target');
    expect(card('Skupina 2')).not.toHaveClass('admin-drop-ready');
    expect(document.querySelectorAll('.admin-drop-ready, .groups-swap-target')).toHaveLength(0);
  });

  it('DIV-007 AC1: after a save the focus returns to the first move select', async () => {
    fakeServer(fake);
    fake.mutate = (method, url) => (method === 'POST' && url === '/api/admin/divisions/move' ? reply(200, { success: true }) : null);
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina 1' });
    const first = screen.getByLabelText('Hráč na presun');
    fireEvent.change(first, { target: { value: 'p-peter' } });
    fireEvent.change(screen.getByLabelText('Cieľová skupina'), { target: { value: 'g-2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Presunúť' }));
    fireEvent.click(screen.getByRole('button', { name: 'Uložiť zmeny' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Zmena je uložená.'));
    await waitFor(() => expect(screen.getByLabelText('Hráč na presun')).toHaveFocus());
  });

  it('DIV-007 AC1: a double tap on the save button sends one request', async () => {
    fakeServer(fake);
    fake.mutate = (method, url) => (method === 'POST' && url === '/api/admin/divisions/move' ? reply(200, { success: true }) : null);
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina 1' });
    const moveForm = screen.getByRole('form', { name: 'Presunúť hráča' });
    fireEvent.change(within(moveForm).getByLabelText('Hráč na presun'), { target: { value: 'p-peter' } });
    fireEvent.change(within(moveForm).getByLabelText('Cieľová skupina'), { target: { value: 'g-2' } });
    fireEvent.click(within(moveForm).getByRole('button', { name: 'Presunúť' }));
    const save = screen.getByRole('button', { name: 'Uložiť zmeny' });
    fireEvent.click(save);
    fireEvent.click(save);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Zmena je uložená.'));
    expect(moveRequests(fake)).toHaveLength(1);
  });

  it('DIV-007 AC1: switching division clears the notice and the picks and shows the other division', async () => {
    fake.divisions = [
      { id: 'div-a', name: 'Muži' },
      { id: 'div-b', name: 'Ženy' },
    ];
    fake.groupsByDivision = {
      'div-b': [{ id: 'g-9', name: 'Skupina 9', locked: false, pinned: false, members: [{ playerId: 'p-zuzana', name: 'Zuzana Balážová', position: 1, pinned: false, preAssigned: false }] }],
    };
    fakeServer(fake);
    fake.mutate = (method, url) => (method === 'POST' && url === '/api/admin/divisions/move' ? reply(200, { success: true, unevenWarning: 'UNEVEN_GROUP_SIZES' }) : null);
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina 1' });
    const moveForm = screen.getByRole('form', { name: 'Presunúť hráča' });
    fireEvent.change(within(moveForm).getByLabelText('Hráč na presun'), { target: { value: 'p-peter' } });
    fireEvent.change(within(moveForm).getByLabelText('Cieľová skupina'), { target: { value: 'g-2' } });
    fireEvent.click(within(moveForm).getByRole('button', { name: 'Presunúť' }));
    fireEvent.click(screen.getByRole('button', { name: 'Uložiť zmeny' }));
    expect(await screen.findByText('Skupiny majú rozdielny počet hráčov. Zmena je uložená.')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Kategória'), { target: { value: 'div-b' } });
    expect(screen.queryByText('Skupiny majú rozdielny počet hráčov. Zmena je uložená.')).not.toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'Skupina 9' })).toBeInTheDocument();
    // The form is read again: the board re-mounts it while the other division loads.
    expect(within(screen.getByRole('form', { name: 'Presunúť hráča' })).getByLabelText('Hráč na presun')).toHaveValue('');
  });

  it('DIV-007 AC1: a 409 MATCH_LOCKED says the groups were locked meanwhile, not that a match is, and reads the groups again', async () => {
    fakeServer(fake);
    fake.mutate = (method, url) => (method === 'POST' && url === '/api/admin/divisions/swap' ? reply(409, { code: 'MATCH_LOCKED' }) : null);
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina 1' });
    const swapForm = screen.getByRole('form', { name: 'Vymeniť dvoch hráčov' });
    fireEvent.change(within(swapForm).getByLabelText('Prvý hráč'), { target: { value: 'p-peter' } });
    fireEvent.change(within(swapForm).getByLabelText('Druhý hráč'), { target: { value: 'p-maria' } });
    fireEvent.click(within(swapForm).getByRole('button', { name: 'Vymeniť' }));
    fireEvent.click(screen.getByRole('button', { name: 'Uložiť zmeny' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Skupina bola medzitým zamknutá. Zmena sa neuložila.');
    expect(alert).toHaveTextContent('Skupiny sa medzitým zmenili. Zobrazujeme aktuálny stav.');
    expect(alert).not.toHaveTextContent('Zápas');
    await waitFor(() => expect(fake.calls.filter((c) => c.method === 'GET' && c.url.endsWith('/groups')).length).toBeGreaterThanOrEqual(2));
  });

  it('DIV-007 AC1: a 409 CONFLICT shows the stale state; REQUEST_IN_PROGRESS asks to try again', async () => {
    fakeServer(fake);
    let answer = 409;
    let code = 'CONFLICT';
    fake.mutate = (method, url) => {
      if (method === 'POST' && url === '/api/admin/divisions/move') return reply(answer, { code });
      return null;
    };
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina 1' });
    const moveForm = screen.getByRole('form', { name: 'Presunúť hráča' });
    const pick = () => {
      fireEvent.change(within(moveForm).getByLabelText('Hráč na presun'), { target: { value: 'p-peter' } });
      fireEvent.change(within(moveForm).getByLabelText('Cieľová skupina'), { target: { value: 'g-2' } });
      fireEvent.click(within(moveForm).getByRole('button', { name: 'Presunúť' }));
    };
    const save = () => fireEvent.click(screen.getByRole('button', { name: 'Uložiť zmeny' }));
    pick();
    save();
    expect(await screen.findByRole('alert')).toHaveTextContent('Výsledok zmeny nie je známy. Skontrolujte skupiny a v prípade potreby ich obnovte.');
    answer = 409;
    code = 'REQUEST_IN_PROGRESS';
    // The change is still staged after the failed save: saving again sends it again.
    save();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Požiadavka sa ešte spracúva. Skontrolujte stav a skúste to znova.'));
  });

  it('DIV-007 AC1: a network error with no answer says so and reads the board again', async () => {
    fakeServer(fake);
    fake.mutate = (method, url) => {
      if (method === 'POST' && url === '/api/admin/divisions/swap') throw new TypeError('Failed to fetch');
      return null;
    };
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina 1' });
    const swapForm = screen.getByRole('form', { name: 'Vymeniť dvoch hráčov' });
    fireEvent.change(within(swapForm).getByLabelText('Prvý hráč'), { target: { value: 'p-peter' } });
    fireEvent.change(within(swapForm).getByLabelText('Druhý hráč'), { target: { value: 'p-maria' } });
    fireEvent.click(within(swapForm).getByRole('button', { name: 'Vymeniť' }));
    fireEvent.click(screen.getByRole('button', { name: 'Uložiť zmeny' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Od servera neprišla odpoveď');
    await waitFor(() => expect(fake.calls.filter((c) => c.method === 'GET' && c.url.endsWith('/groups')).length).toBeGreaterThanOrEqual(2));
  });

  it('DIV-007 AC1: an uneven result from the server is shown as a plain notice, not dropped', async () => {
    fakeServer(fake);
    fake.mutate = (method, url) => (method === 'POST' && url === '/api/admin/divisions/move' ? reply(200, { success: true, unevenWarning: 'UNEVEN_GROUP_SIZES' }) : null);
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina 1' });
    const moveForm = screen.getByRole('form', { name: 'Presunúť hráča' });
    fireEvent.change(within(moveForm).getByLabelText('Hráč na presun'), { target: { value: 'p-peter' } });
    fireEvent.change(within(moveForm).getByLabelText('Cieľová skupina'), { target: { value: 'g-2' } });
    fireEvent.click(within(moveForm).getByRole('button', { name: 'Presunúť' }));
    fireEvent.click(screen.getByRole('button', { name: 'Uložiť zmeny' }));
    expect(await screen.findByText('Skupiny majú rozdielny počet hráčov. Zmena je uložená.')).toBeInTheDocument();
  });

  it('DIV-007 AC1: a division without groups shows the empty state, and a failed groups read shows the error with a retry', async () => {
    fake.groups = [];
    fakeServer(fake);
    const { unmount } = renderScreen();
    expect(await screen.findByText('Kategória zatiaľ nemá skupiny')).toBeInTheDocument();
    unmount();

    const m = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
      if (url.endsWith('/api/admin/divisions')) return reply(200, fake.divisions);
      return reply(500, { code: 'INTERNAL_ERROR' });
    });
    vi.stubGlobal('fetch', m);
    renderScreen();
    expect(await screen.findByText('Skupiny sa nepodarilo načítať')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Skúsiť znova' })).toBeEnabled();
  });

  it('DIV-007 AC1: when the divisions fail to load, a retry button asks again', async () => {
    let failing = true;
    const m = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
      if (url.endsWith('/api/admin/divisions')) return failing ? reply(500, { code: 'INTERNAL_ERROR' }) : reply(200, fake.divisions);
      return reply(200, fake.groups);
    });
    vi.stubGlobal('fetch', m);
    renderScreen();
    expect(await screen.findByText('Skupiny sa nepodarilo načítať')).toBeInTheDocument();
    failing = false;
    fireEvent.click(screen.getByRole('button', { name: 'Skúsiť znova' }));
    expect(await screen.findByRole('region', { name: 'Skupina 1' })).toBeInTheDocument();
  });
});

describe('DIV-008 AC1: the groups screen locks the division and shows the schedule of each group', () => {
  // Three players in one group (Berger rounds 1 to 3, each with one bye), one player in the other.
  const before = (): BoardGroup[] => [
    { id: 'g-1', name: 'Skupina 1', locked: false, pinned: false, members: [
      { playerId: 'p-peter', name: 'Peter Novák', position: 1, pinned: false, preAssigned: false },
      { playerId: 'p-jozef', name: 'Jozef Horváth', position: 2, pinned: false, preAssigned: false },
      { playerId: 'p-maria', name: 'Mária Kováčová', position: 3, pinned: false, preAssigned: false },
    ] },
    { id: 'g-2', name: 'Skupina 2', locked: false, pinned: false, members: [{ playerId: 'p-martin', name: 'Martin Tóth', position: 1, pinned: false, preAssigned: false }] },
  ];
  const locked = (groups: BoardGroup[]): BoardGroup[] => groups.map((g) => ({ ...g, locked: true }));
  const fixture = (id: string, round: number, a: [string, string] | null, b: [string, string] | null) => ({
    id,
    round,
    stage: 'group',
    status: 'scheduled',
    called: false,
    playerA: a ? { id: a[0], name: a[1] } : null,
    playerB: b ? { id: b[0], name: b[1] } : null,
    tableLabel: null,
  });
  const schedule = () => ({
    divisions: [
      {
        id: 'div-a',
        name: 'Muži',
        stage: 'group_stage',
        groups: [
          {
            id: 'g-1',
            name: 'Skupina 1',
            standings: [],
            fixtures: [
              fixture('m-2', 2, ['p-peter', 'Peter Novák'], ['p-jozef', 'Jozef Horváth']),
              fixture('m-1', 1, ['p-jozef', 'Jozef Horváth'], ['p-maria', 'Mária Kováčová']),
              fixture('m-3', 3, ['p-maria', 'Mária Kováčová'], ['p-peter', 'Peter Novák']),
            ],
          },
          { id: 'g-2', name: 'Skupina 2', standings: [], fixtures: [] },
        ],
      },
    ],
  });
  let fake: Fake;

  beforeEach(() => {
    fake = { groups: before(), divisions: [{ id: 'div-a', name: 'Muži', stage: 'started' }], calls: [] };
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('DIV-008 AC1: the lock is offered only for a started division, and its confirmation names the groups and the group with no match', async () => {
    fakeServer(fake);
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina 1' });
    fireEvent.click(screen.getByRole('button', { name: 'Začať zápasy v skupinách' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Zápasy sa začnú v 2 skupinách.')).toBeInTheDocument();
    expect(within(dialog).getByText('V skupinách sú 4 hráči.')).toBeInTheDocument();
    expect(within(dialog).getByText('Skupina 2 má iba jedného hráča, takže v nej nebude žiadny zápas.')).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Začať zápasy' })).toBeEnabled());
    expect(fake.calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('DIV-008 AC1: no lock button for a division that is not started', async () => {
    fake.divisions = [{ id: 'div-a', name: 'Muži', stage: 'group_stage' }];
    fakeServer(fake);
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina 1' });
    expect(screen.queryByRole('button', { name: 'Začať zápasy v skupinách' })).not.toBeInTheDocument();
  });

  it('DIV-008 AC1: confirming the lock sends it, then reads the groups, the division list and the open schedule again', async () => {
    fakeServer(fake);
    fake.mutate = (method, url) => {
      if (method === 'POST' && url === '/api/admin/divisions/div-a/lock') {
        fake.groups = locked(fake.groups);
        fake.divisions = [{ id: 'div-a', name: 'Muži', stage: 'group_stage' }];
        fake.standings = schedule();
        return reply(200, { groups: fake.groups.map((g) => ({ id: g.id, name: g.name, locked: true })), matchesCount: 3 });
      }
      return null;
    };
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina 1' });
    // The schedule is open before the lock: it must be read again after it, and then list the new fixtures.
    fireEvent.click(screen.getByRole('button', { name: 'Bergerov rozpis' }));
    expect(await screen.findByText(/Rozpis tejto skupiny ešte nie je/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Začať zápasy v skupinách' }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Začať zápasy' })).toBeEnabled());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Začať zápasy' }));
    expect(await screen.findByText('Zápasy v skupinách kategórie Muži sa začali. Vytvorili sa 3 zápasy.')).toBeInTheDocument();
    expect(fake.calls.filter((c) => c.method === 'POST').map((c) => c.url)).toEqual(['/api/admin/divisions/div-a/lock']);
    expect(within(card('Skupina 1')).getByText('ZAMKNUTÁ')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Začať zápasy v skupinách' })).not.toBeInTheDocument();
    const panel = screen.getByRole('region', { name: 'Rozpis skupinových zápasov' });
    expect(await within(panel).findByRole('region', { name: '1. kolo' })).toBeInTheDocument();
  });

  it('DIV-008 AC1: before the lock the schedule says so and shows no invented fixture', async () => {
    fakeServer(fake);
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina 1' });
    fireEvent.click(screen.getByRole('button', { name: 'Bergerov rozpis' }));
    expect(await screen.findByRole('heading', { name: 'Rozpis skupinových zápasov' })).toBeInTheDocument();
    expect(await screen.findByText(/Rozpis tejto skupiny ešte nie je/)).toBeInTheDocument();
    expect(screen.queryByText(/proti/)).not.toBeInTheDocument();
  });

  it('DIV-008 AC1: after the lock the schedule lists each round in the server order, names the resting player of an odd group, and filters by round', async () => {
    fake.groups = locked(before());
    fake.standings = schedule();
    fakeServer(fake);
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina 1' });
    fireEvent.click(screen.getByRole('button', { name: 'Bergerov rozpis' }));
    const panel = await screen.findByRole('region', { name: 'Rozpis skupinových zápasov' });
    expect(await within(panel).findByRole('region', { name: '1. kolo' })).toHaveTextContent('Odpočíva: Peter Novák');
    expect(within(panel).getByRole('region', { name: '2. kolo' })).toHaveTextContent('Odpočíva: Mária Kováčová');
    expect(within(panel).getByRole('region', { name: '3. kolo' })).toHaveTextContent('Odpočíva: Jozef Horváth');
    const order = within(panel).getAllByRole('article').map((a) => a.querySelector('strong')?.textContent);
    expect(order).toEqual(['Jozef Horváth proti Mária Kováčová', 'Peter Novák proti Jozef Horváth', 'Mária Kováčová proti Peter Novák']);
    fireEvent.change(within(panel).getByLabelText('Kolo rozpisu'), { target: { value: '2' } });
    expect(within(panel).getAllByRole('article')).toHaveLength(1);
    expect(within(panel).getAllByRole('article')[0]).toHaveTextContent('Peter Novák proti Jozef Horváth');
  });

  it('DIV-008 AC1: a locked group with fewer than two players says it has no matches', async () => {
    fake.groups = locked(before());
    fake.standings = schedule();
    fakeServer(fake);
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina 1' });
    fireEvent.click(screen.getByRole('button', { name: 'Bergerov rozpis' }));
    fireEvent.change(await screen.findByLabelText('Skupina'), { target: { value: 'g-2' } });
    expect(await screen.findByText('V tejto skupine nebudú žiadne zápasy: má menej ako dvoch hráčov.')).toBeInTheDocument();
  });

  // The server applied the lock; the answer to the admin did not arrive (or another admin locked first). The board must show
  // the locked groups: without the groups read that follows a failed lock, it would keep move and swap active.
  const applyLock = () => {
    fake.groups = locked(fake.groups);
    fake.divisions = [{ id: 'div-a', name: 'Muži', stage: 'group_stage' }];
  };
  const confirmLock = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Začať zápasy v skupinách' }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Začať zápasy' })).toBeEnabled());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Začať zápasy' }));
  };

  it('DIV-008 AC1: a lost answer to the lock that the server applied shows the groups locked, with no move or lock left open', async () => {
    fakeServer(fake);
    fake.mutate = (method, url) => {
      if (method === 'POST' && url === '/api/admin/divisions/div-a/lock') {
        applyLock();
        throw new TypeError('Failed to fetch');
      }
      return null;
    };
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina 1' });
    await confirmLock();
    await waitFor(() => expect(within(card('Skupina 1')).getByText('ZAMKNUTÁ')).toBeInTheDocument());
    expect(within(card('Skupina 1')).getAllByTestId('group-member')[0]).toHaveAttribute('draggable', 'false');
    expect(screen.queryByRole('button', { name: 'Začať zápasy v skupinách' })).not.toBeInTheDocument();
  });

  it('DIV-008 AC1: another admin locked the groups first (409 MATCH_LOCKED): the board shows them locked and reads them again', async () => {
    fakeServer(fake);
    fake.mutate = (method, url) => {
      if (method === 'POST' && url === '/api/admin/divisions/div-a/lock') {
        applyLock();
        return reply(409, { code: 'MATCH_LOCKED' });
      }
      return null;
    };
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina 1' });
    await confirmLock();
    await waitFor(() => expect(within(card('Skupina 1')).getByText('ZAMKNUTÁ')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Začať zápasy v skupinách' })).not.toBeInTheDocument();
    expect(fake.calls.filter((c) => c.method === 'GET' && c.url.endsWith('/groups')).length).toBeGreaterThanOrEqual(2);
  });

  it('DIV-008 AC1: the lock dialog opens also when the division has no groups to show', async () => {
    fake.groupsByDivision = { 'div-a': [] };
    fakeServer(fake);
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: 'Začať zápasy v skupinách' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Začať zápasy v skupinách kategórie Muži?' })).toBeInTheDocument();
  });

  it('DIV-008 AC1: a group that has a schedule is not shown as not locked, and a board that disagrees with it is read again', async () => {
    fake.standings = schedule();
    fakeServer(fake);
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina 1' });
    fireEvent.click(screen.getByRole('button', { name: 'Bergerov rozpis' }));
    expect(await screen.findByRole('region', { name: '1. kolo' })).toBeInTheDocument();
    expect(screen.queryByText(/Rozpis tejto skupiny ešte nie je/)).not.toBeInTheDocument();
    await waitFor(() => expect(fake.calls.filter((c) => c.method === 'GET' && c.url.endsWith('/groups')).length).toBeGreaterThanOrEqual(2));
  });

  it('DIV-008 AC1: Obnoviť reads the groups and the division list again', async () => {
    fakeServer(fake);
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina 1' });
    const divisionReads = () => fake.calls.filter((c) => c.method === 'GET' && c.url === '/api/admin/divisions').length;
    const initial = divisionReads();
    fireEvent.click(screen.getByRole('button', { name: 'Obnoviť' }));
    await waitFor(() => expect(divisionReads()).toBeGreaterThan(initial));
  });

  it('DIV-008 AC1: closing the schedule with X gives the focus back to the Bergerov rozpis button', async () => {
    fakeServer(fake);
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina 1' });
    fireEvent.click(screen.getByRole('button', { name: 'Bergerov rozpis' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Zavrieť rozpis' }));
    expect(screen.getByRole('button', { name: 'Bergerov rozpis' })).toHaveFocus();
  });
});
