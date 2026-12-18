// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { GroupsScreen } from '../GroupsScreen';
import type { BoardGroup } from '../groups-model';

interface Call {
  method: string;
  url: string;
  body?: unknown;
  requestId: string | null;
}

// Synthetic names from docs/05-slovak.md; no real player data. Sizes 4, 3, 3: even.
const member = (playerId: string, name: string, position: number) => ({ playerId, name, position, pinned: false, preAssigned: false });
const board = (): BoardGroup[] => [
  {
    id: 'g-a',
    name: 'Skupina A',
    locked: false,
    pinned: false,
    members: [member('p-peter', 'Peter Novák', 1), member('p-jozef', 'Jozef Horváth', 2), member('p-maria', 'Mária Kováčová', 3), member('p-martin', 'Martin Tóth', 4)],
  },
  {
    id: 'g-b',
    name: 'Skupina B',
    locked: false,
    pinned: false,
    members: [member('p-lucia', 'Lucia Hudecová', 1), member('p-tomas', 'Tomáš Blaho', 2), member('p-zuzana', 'Zuzana Balážová', 3)],
  },
  {
    id: 'g-c',
    name: 'Skupina C',
    locked: false,
    pinned: false,
    members: [member('p-ivan', 'Ivan Kollár', 1), member('p-eva', 'Eva Šimková', 2), member('p-adam', 'Adam Lukáč', 3)],
  },
];

const json = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** A fake of the divisions routes. `answers` gives the next answers of the move and swap routes, in order. */
type Answer = (body: unknown, state: { groups: BoardGroup[] }) => Response;

/** The board after a move or a swap the server applies (the fake keeps the board the server would hold). */
function moveIn(groups: BoardGroup[], body: { playerId: string; targetGroupId: string }): BoardGroup[] {
  const moving = groups.flatMap((g) => g.members).find((m) => m.playerId === body.playerId);
  if (!moving) return groups;
  return groups.map((g) =>
    g.id === body.targetGroupId
      ? { ...g, members: [...g.members.filter((m) => m.playerId !== body.playerId), moving] }
      : { ...g, members: g.members.filter((m) => m.playerId !== body.playerId) },
  );
}
function swapIn(groups: BoardGroup[], body: { player1Id: string; player2Id: string }): BoardGroup[] {
  const members = groups.flatMap((g) => g.members);
  const a = members.find((m) => m.playerId === body.player1Id);
  const b = members.find((m) => m.playerId === body.player2Id);
  if (!a || !b) return groups;
  const swap = (m: (typeof a)) => (m.playerId === a.playerId ? b : m.playerId === b.playerId ? a : m);
  return groups.map((g) => ({ ...g, members: g.members.map(swap) }));
}

function fakeServer(options: { answers?: Record<string, Answer[]>; groups?: BoardGroup[] } = {}) {
  const calls: Call[] = [];
  const state = { groups: options.groups ?? board() };
  const answers: Record<string, Answer[]> = Object.fromEntries(Object.entries(options.answers ?? {}).map(([k, v]) => [k, [...v]]));
  const mock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname + input.search : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const requestId = new Headers(init?.headers).get('X-Request-ID');
    calls.push({ method, url, body, requestId });
    const path = url.split('?')[0];
    if (method === 'GET' && path.endsWith('/api/admin/divisions')) return json(200, [{ id: 'div-a', name: 'Muži' }]);
    if (method === 'GET' && path.endsWith('/api/admin/divisions/div-a/groups')) return json(200, state.groups);
    if (method === 'GET' && path.endsWith('/api/admin/divisions/div-a/group-sizes')) return json(200, { playerCount: 10, groupSizes: [4, 3, 3], smallDivisionOptions: [] });
    if (method === 'GET' && path.endsWith('/api/admin/players')) return json(200, { players: [] });
    const last = path.split('/').pop() ?? '';
    if (method === 'POST' && (last === 'move' || last === 'swap')) {
      const next = answers[last]?.shift();
      if (next) return next(body, state);
      return json(200, { success: true });
    }
    throw new Error(`unexpected ${method} ${url}`);
  });
  vi.stubGlobal('fetch', mock);
  return { calls, state };
}

function renderScreen() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <GroupsScreen />
    </QueryClientProvider>,
  );
}

const posts = (calls: Call[], last: string) => calls.filter((c) => c.method === 'POST' && c.url.endsWith(`/${last}`));
const saveButton = () => screen.getByRole('button', { name: 'Uložiť zmeny' });
const card = (name: string) => screen.getByRole('region', { name });

/** Stage a move of one player through the move form (the tap way). */
function stageMove(playerId: string, targetGroupId: string) {
  const form = screen.getByRole('form', { name: 'Presunúť hráča' });
  fireEvent.change(within(form).getByLabelText('Hráč na presun'), { target: { value: playerId } });
  fireEvent.change(within(form).getByLabelText('Cieľová skupina'), { target: { value: targetGroupId } });
  fireEvent.click(within(form).getByRole('button', { name: 'Presunúť' }));
}

/** Stage a swap of two players through the swap form (the tap way). */
function stageSwap(first: string, second: string) {
  const form = screen.getByRole('form', { name: 'Vymeniť dvoch hráčov' });
  fireEvent.change(within(form).getByLabelText('Prvý hráč'), { target: { value: first } });
  fireEvent.change(within(form).getByLabelText('Druhý hráč'), { target: { value: second } });
  fireEvent.click(within(form).getByRole('button', { name: 'Vymeniť' }));
}

describe('DIV-007 AC2: an uneven size after a move shows a warning but is allowed', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('DIV-007 AC2: a move that leaves uneven sizes shows the warning in the preview, and the save is still allowed', async () => {
    const { calls } = fakeServer();
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina A' });
    // Lucia leaves B (3) for A (4): sizes 5, 2, 3.
    stageMove('p-lucia', 'g-a');
    expect(await screen.findByText('Skupiny majú rozdielny počet hráčov. Zmena je povolená, skontrolujte náhľad.')).toBeInTheDocument();
    expect(posts(calls, 'move')).toHaveLength(0);
    fireEvent.click(saveButton());
    await waitFor(() => expect(posts(calls, 'move')).toHaveLength(1));
    expect(posts(calls, 'move')[0].body).toEqual({ playerId: 'p-lucia', targetGroupId: 'g-a' });
  });

  it('DIV-007 AC2: a move that keeps the sizes within one of each other and at least three shows no warning', async () => {
    fakeServer();
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina A' });
    // Peter leaves A (4) for B (3): sizes 3, 4, 3.
    stageMove('p-peter', 'g-b');
    expect(screen.getByTestId('groups-preview')).toBeInTheDocument();
    expect(screen.queryByText('Skupiny majú rozdielny počet hráčov. Zmena je povolená, skontrolujte náhľad.')).not.toBeInTheDocument();
  });
});

describe('DIV-007 AC3: the preview shows every change since the last saved state', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('DIV-007 AC3: each staged change is listed in order with its players and groups, and nothing is sent before the save', async () => {
    const { calls } = fakeServer();
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina A' });
    stageMove('p-peter', 'g-b');
    stageSwap('p-maria', 'p-ivan');
    const preview = await screen.findByTestId('groups-preview');
    const items = within(preview).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Peter Novák: Skupina A → Skupina B');
    expect(items[1]).toHaveTextContent('Výmena: Mária Kováčová ↔ Ivan Kollár');
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
    // The board shows the changes as they would be saved.
    expect(within(card('Skupina B')).getAllByTestId('group-member')[3]).toHaveTextContent('Peter Novák');
  });

  it('DIV-007 AC3: saving sends the staged changes in the order they were made, then reads the groups again', async () => {
    const { calls } = fakeServer();
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina A' });
    stageMove('p-peter', 'g-b');
    stageSwap('p-maria', 'p-ivan');
    fireEvent.click(saveButton());
    await waitFor(() => expect(posts(calls, 'swap')).toHaveLength(1));
    const order = calls.filter((c) => c.method === 'POST').map((c) => c.url.split('/').pop());
    expect(order).toEqual(['move', 'swap']);
    expect(posts(calls, 'move')[0].body).toEqual({ playerId: 'p-peter', targetGroupId: 'g-b' });
    expect(posts(calls, 'swap')[0].body).toEqual({ player1Id: 'p-maria', player2Id: 'p-ivan' });
    expect(await screen.findByText('Zmena je uložená.')).toBeInTheDocument();
    expect(screen.queryByTestId('groups-preview')).not.toBeInTheDocument();
  });

  it('DIV-007 AC3: cancelling the preview sends nothing and puts the board back as it was', async () => {
    const { calls } = fakeServer();
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina A' });
    stageMove('p-peter', 'g-b');
    fireEvent.click(screen.getByRole('button', { name: 'Zrušiť zmeny' }));
    expect(screen.queryByTestId('groups-preview')).not.toBeInTheDocument();
    expect(within(card('Skupina A')).getAllByTestId('group-member')).toHaveLength(4);
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
  });

  it('DIV-006 AC1: the draw waits until the unsaved changes are saved or cancelled', async () => {
    fakeServer();
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina A' });
    stageMove('p-peter', 'g-b');
    expect(screen.getByRole('button', { name: 'Automaticky rozdeliť do skupín' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Zrušiť zmeny' }));
    expect(screen.getByRole('button', { name: 'Automaticky rozdeliť do skupín' })).toBeEnabled();
  });

  it('DIV-007 AC3: a save after another admin changed the board sends nothing, shows the board as it is now, and keeps only the changes that still apply', async () => {
    const { calls, state } = fakeServer();
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina A' });
    stageMove('p-peter', 'g-b');
    // Another admin moves Martin to B meanwhile.
    state.groups = state.groups.map((g) =>
      g.id === 'g-a'
        ? { ...g, members: g.members.filter((m) => m.playerId !== 'p-martin') }
        : g.id === 'g-b'
          ? { ...g, members: [...g.members, member('p-martin', 'Martin Tóth', 4)] }
          : g,
    );
    fireEvent.click(saveButton());
    expect(await screen.findByRole('alert')).toHaveTextContent('Skupiny sa medzitým zmenili. Zobrazujeme aktuálny stav.');
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
    // The change still applies to the board as it is now, so the admin can save it after a look.
    expect(screen.getByTestId('groups-preview')).toBeInTheDocument();
    fireEvent.click(saveButton());
    await waitFor(() => expect(posts(calls, 'move')).toHaveLength(1));
  });
});

describe('the web forms (DIV-007 AC3): a failed save keeps the unsaved changes and the typed choices', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('DIV-007 AC3: after a failed save the staged change stays on the screen and the choice typed in the move form is kept', async () => {
    fakeServer({ answers: { move: [() => json(409, { code: 'MATCH_LOCKED' })] } });
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina A' });
    stageMove('p-peter', 'g-b');
    const form = screen.getByRole('form', { name: 'Presunúť hráča' });
    fireEvent.change(within(form).getByLabelText('Hráč na presun'), { target: { value: 'p-jozef' } });
    fireEvent.click(saveButton());
    expect(await screen.findByRole('alert')).toHaveTextContent('Skupina bola medzitým zamknutá. Zmena sa neuložila.');
    expect(screen.getByTestId('groups-preview')).toBeInTheDocument();
    expect(within(screen.getByRole('form', { name: 'Presunúť hráča' })).getByLabelText('Hráč na presun')).toHaveValue('p-jozef');
  });

  it('DIV-007 AC1: a 520 answer to a save, then a retry, sends the same request id again', async () => {
    const { calls } = fakeServer({ answers: { move: [() => json(520, { code: 'INTERNAL_ERROR' })] } });
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina A' });
    stageMove('p-peter', 'g-b');
    fireEvent.click(saveButton());
    await waitFor(() => expect(posts(calls, 'move')).toHaveLength(1));
    // The change is still staged after the failed answer: the retry sends it again with the same id.
    await waitFor(() => expect(saveButton()).not.toBeDisabled());
    fireEvent.click(saveButton());
    await waitFor(() => expect(posts(calls, 'move')).toHaveLength(2));
    const [first, second] = posts(calls, 'move');
    expect(first.requestId).toBeTruthy();
    expect(second.requestId).toBe(first.requestId);
    expect(second.body).toEqual(first.body);
  });
});

describe('DIV-007 AC3: a partial save is checked against the board and never applied twice', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('DIV-007 AC3: a refused change stops the save; the change before it is saved, the refused one and the later one stay in the preview', async () => {
    const { calls } = fakeServer({
      answers: {
        move: [(body, st) => { st.groups = moveIn(st.groups, body as { playerId: string; targetGroupId: string }); return json(200, { success: true }); }],
        swap: [() => json(409, { code: 'MATCH_LOCKED' })],
      },
    });
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina A' });
    stageMove('p-peter', 'g-b');
    stageSwap('p-maria', 'p-ivan');
    stageMove('p-lucia', 'g-c');
    fireEvent.click(saveButton());
    expect(await screen.findByRole('alert')).toHaveTextContent('Skupina bola medzitým zamknutá. Zmena sa neuložila.');
    expect(posts(calls, 'move')).toHaveLength(1);
    expect(posts(calls, 'swap')).toHaveLength(1);
    const items = within(screen.getByTestId('groups-preview')).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Výmena: Mária Kováčová ↔ Ivan Kollár');
    expect(items[1]).toHaveTextContent('Lucia Hudecová: Skupina B → Skupina C');
  });

  it('DIV-007 AC3: a change that got no answer is shown as uncertain and kept out of the preview; the next save sends it with the same request id', async () => {
    const { calls } = fakeServer({
      answers: {
        move: [(body, st) => { st.groups = moveIn(st.groups, body as { playerId: string; targetGroupId: string }); return json(200, { success: true }); }],
        // The server applies the swap and the answer is lost on the way back.
        swap: [(body, st) => { st.groups = swapIn(st.groups, body as { player1Id: string; player2Id: string }); throw new TypeError('Failed to fetch'); }],
      },
    });
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina A' });
    stageMove('p-peter', 'g-b');
    stageSwap('p-maria', 'p-ivan');
    stageMove('p-lucia', 'g-c');
    fireEvent.click(saveButton());
    expect(await screen.findByRole('alert')).toHaveTextContent('Od servera neprišla odpoveď');
    // The board shows the swap once, as the server holds it: Mária is in Skupina C, not swapped back.
    expect(within(card('Skupina C')).getAllByTestId('group-member').map((li) => li.textContent).join(' ')).toContain('Mária Kováčová');
    const items = within(screen.getByTestId('groups-preview')).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Výsledok nie je známy');
    expect(items[0]).toHaveTextContent('Výmena: Mária Kováčová ↔ Ivan Kollár');
    fireEvent.click(saveButton());
    await waitFor(() => expect(posts(calls, 'swap')).toHaveLength(2));
    const [first, second] = posts(calls, 'swap');
    expect(second.requestId).toBe(first.requestId);
    expect(second.body).toEqual(first.body);
    await waitFor(() => expect(posts(calls, 'move')).toHaveLength(2));
    // Applied once: Mária stays in Skupina C after the second save.
    expect(within(card('Skupina C')).getAllByTestId('group-member').map((li) => li.textContent).join(' ')).toContain('Mária Kováčová');
    expect(screen.queryByTestId('groups-preview')).not.toBeInTheDocument();
  });

  it('DIV-006 AC2: pins and placement wait while changes are unsaved, so a pin cannot change the board under the preview', async () => {
    fakeServer();
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina A' });
    stageMove('p-peter', 'g-b');
    expect(screen.getByRole('button', { name: 'Pripnúť hráča Lucia Hudecová' })).toBeDisabled();
    expect(within(screen.getByRole('form', { name: 'Priradiť hráča do skupiny' })).getByRole('button', { name: 'Priradiť' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Zrušiť zmeny' }));
    expect(screen.getByRole('button', { name: 'Pripnúť hráča Lucia Hudecová' })).toBeEnabled();
  });
});
