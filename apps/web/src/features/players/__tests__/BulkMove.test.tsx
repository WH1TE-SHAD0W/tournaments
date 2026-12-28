// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { PlayersScreen } from '../PlayersScreen';

// Synthetic players (Slovak sample names, docs/05-slovak.md). Ids are fixed so the sorted body is checkable.
const PLAYERS = [
  { id: 'p1', name: 'Mária Kováčová', age: 34, sex: 'F', status: 'active', source: 'qr', divisionId: 'd1' },
  { id: 'p2', name: 'Peter Novák', age: 40, sex: 'M', status: 'active', source: 'qr', divisionId: 'd1' },
  { id: 'p3', name: 'Ján Varga', age: 12, sex: 'M', status: 'active', source: 'qr', divisionId: 'd2' },
  { id: 'p4', name: 'Lucia Horváthová', age: 22, sex: 'F', status: 'active', source: 'qr', divisionId: 'd1' },
  { id: 'p5', name: 'Tomáš Baláž', age: 51, sex: 'M', status: 'active', source: 'qr', divisionId: 'd1' },
  { id: 'p6', name: 'Zuzana Kráľová', age: 30, sex: 'F', status: 'active', source: 'qr', divisionId: 'd1' },
];
const DIVISIONS = [
  { id: 'd1', name: 'Muži 18–35', stage: 'groups' },
  { id: 'd2', name: 'Deti do 18', stage: 'groups' },
];

type Player = (typeof PLAYERS)[number];
type Group = { id: string; name: string; locked: boolean };

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

interface MoveCall {
  body: Record<string, unknown>;
  requestId: string | null;
}

type MoveAnswer = Response | Error | null;

interface ServerOptions {
  players?: Player[];
  /** The groups of division d2 at the time of the read: a function, so a test can lock them mid-flow. */
  groups?: () => Group[];
  /** The first N reads of the groups of d2 answer 500. */
  groupsFailures?: number;
  /** Decides each move's answer; `null` means the move succeeds. May wait, to test a move in flight. */
  moveAnswer?: (call: MoveCall, attempt: number) => MoveAnswer | Promise<MoveAnswer>;
}

/**
 * Fake server for the bulk move: the list (filtered by `q` and `divisionId`, as the server does), the public tournament,
 * the groups of a division and `POST /api/admin/divisions/move-players`.
 */
function fakeServer(opts: ServerOptions = {}) {
  let db = (opts.players ?? PLAYERS).map((p) => ({ ...p }));
  const moves: MoveCall[] = [];
  let groupReads = 0;
  let failuresLeft = opts.groupsFailures ?? 0;
  const m = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw, 'http://localhost');
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = new Headers(init?.headers);
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    if (url.pathname === '/api/public/tournament') return reply(200, { name: 'Rally Open', date: '2026-12-29', venue: 'Bratislava', divisions: DIVISIONS });
    // REG-004 AC2: the possible-duplicates section reads its own route; these tests have no pair to show.
    if (url.pathname === '/api/admin/players/duplicates' && method === 'GET') return reply(200, { pairs: [] });
    if (url.pathname === '/api/admin/players' && method === 'GET') {
      const q = url.searchParams.get('q');
      const divisionId = url.searchParams.get('divisionId');
      const fold = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
      const list = db.filter((p) => (!divisionId || p.divisionId === divisionId) && (!q || fold(p.name).includes(fold(q))));
      return reply(200, { players: list.map((p) => ({ ...p, phone: null, email: null, personalTokenHash: 'hash-not-real', divisionManual: false, isDuplicate: false, createdAt: '2026-12-01', updatedAt: '2026-12-01' })) });
    }
    if (url.pathname === '/api/admin/divisions/d2/groups' && method === 'GET') {
      groupReads += 1;
      if (failuresLeft > 0) {
        failuresLeft -= 1;
        return reply(500, { code: 'INTERNAL_ERROR' });
      }
      return reply(200, opts.groups ? opts.groups() : []);
    }
    if (url.pathname === '/api/admin/divisions/d1/groups' && method === 'GET') return reply(200, []);
    if (url.pathname === '/api/admin/divisions/move-players' && method === 'POST') {
      const call: MoveCall = { body, requestId: headers.get('X-Request-ID') };
      moves.push(call);
      const answer = opts.moveAnswer ? await opts.moveAnswer(call, moves.length) : null;
      if (answer instanceof Error) throw answer;
      if (answer) return answer;
      const ids = body.playerIds as string[];
      db = db.map((p) => (ids.includes(p.id) ? { ...p, divisionId: body.targetDivisionId as string } : p));
      return reply(200, { movedCount: ids.length });
    }
    return reply(404, { code: 'NOT_FOUND' });
  });
  vi.stubGlobal('fetch', m);
  return {
    moves,
    groupReads: () => groupReads,
    currentDivisionOf: (id: string) => db.find((p) => p.id === id)?.divisionId ?? null,
    /** Takes a player off the tournament, as a background change would. */
    remove: (id: string) => {
      db = db.filter((p) => p.id !== id);
    },
    /** Adds a player, as a registration made after the page was opened would. */
    add: (player: Player) => {
      db = [...db, { ...player }];
    },
  };
}

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <PlayersScreen />
    </QueryClientProvider>,
  );
  return client;
}

async function rowOf(name: string) {
  const cell = await screen.findByText(name);
  return cell.closest('tr')!;
}

/** The checkbox of one player's row (the row's own select box). */
async function boxOf(name: string) {
  return within(await rowOf(name)).getByRole('checkbox');
}

const bar = () => screen.getByRole('region', { name: 'Hromadný presun hráčov' });

/** Chooses the target division in the bar. */
function chooseTarget(label: string) {
  fireEvent.change(within(bar()).getByRole('combobox', { name: 'Presunúť vybraných hráčov do' }), { target: { value: DIVISIONS.find((d) => d.name === label)!.id } });
}

/** Waits until the bar's move button can be pressed (the target's groups have been read). */
async function enabledMove() {
  const button = within(bar()).getByRole('button', { name: /Presunúť vybraných/ });
  await waitFor(() => expect(button).toBeEnabled());
  return button;
}

/** A gate a test opens when it is ready: the server waits on it, so a move stays in flight. */
function gate() {
  let open: () => void = () => undefined;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

const NEW_PLAYER: Player = { id: 'p7', name: 'Erik Hudák', age: 19, sex: 'M', status: 'active', source: 'qr', divisionId: null as unknown as string };

describe('DIV-003 AC1: the selection of players for a bulk move', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('DIV-003 AC1: the count includes a selected player a filter hides, and the bar says how many are hidden', async () => {
    fakeServer();
    renderScreen();
    fireEvent.click(await boxOf('Mária Kováčová'));
    fireEvent.click(await boxOf('Peter Novák'));
    expect(within(bar()).getByRole('status')).toHaveTextContent('Vybraní 2 hráči');

    fireEvent.change(screen.getByLabelText('Hľadať hráča podľa mena'), { target: { value: 'Ján' } });
    await waitFor(() => expect(screen.queryByText('Mária Kováčová')).toBeNull());
    expect(within(bar()).getByRole('status')).toHaveTextContent('Vybraní 2 hráči');
    expect(within(bar()).getByText('2 hráči sú skrytí filtrom')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Hľadať hráča podľa mena'), { target: { value: '' } });
    expect(await boxOf('Mária Kováčová')).toBeChecked();
    expect(await boxOf('Peter Novák')).toBeChecked();
  });

  it('DIV-003 AC1: "select all shown" selects every shown row and clears them when all are selected', async () => {
    fakeServer();
    renderScreen();
    await rowOf('Mária Kováčová');
    const all = screen.getByRole('checkbox', { name: 'Vybrať všetkých zobrazených hráčov' });
    fireEvent.click(all);
    expect(within(bar()).getByRole('status')).toHaveTextContent('Vybraných 6 hráčov');
    fireEvent.click(all);
    expect(screen.queryByRole('region', { name: 'Hromadný presun hráčov' })).toBeNull();
  });

  it('DIV-003 AC1: a player the refreshed list no longer has leaves the selection', async () => {
    const server = fakeServer();
    const client = renderScreen();
    fireEvent.click(await boxOf('Ján Varga'));
    fireEvent.click(await boxOf('Peter Novák'));
    expect(within(bar()).getByRole('status')).toHaveTextContent('Vybraní 2 hráči');
    // The tournament loses Ján; the next read of the whole list drops him from the selection.
    server.remove('p3');
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['admin', 'players'] });
    });
    await waitFor(() => expect(within(bar()).getByRole('status')).toHaveTextContent('Vybraný 1 hráč'));
  });

  it('DIV-003 AC1: a player who registered after the page opened can be ticked, and "select all shown" includes him', async () => {
    const server = fakeServer();
    renderScreen();
    await rowOf('Mária Kováčová');
    server.add(NEW_PLAYER);
    fireEvent.change(screen.getByLabelText('Hľadať hráča podľa mena'), { target: { value: 'Hudák' } });
    expect(await boxOf('Erik Hudák')).not.toBeChecked();
    fireEvent.click(await boxOf('Erik Hudák'));
    expect(within(bar()).getByRole('status')).toHaveTextContent('Vybraný 1 hráč');
    expect(await boxOf('Erik Hudák')).toBeChecked();

    // Off by his own box, then "select all shown" takes him back in: it includes a player found by search.
    fireEvent.click(await boxOf('Erik Hudák'));
    expect(screen.queryByRole('region', { name: 'Hromadný presun hráčov' })).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Vybrať všetkých zobrazených hráčov' }));
    expect(within(bar()).getByRole('status')).toHaveTextContent('Vybraný 1 hráč');
    expect(await boxOf('Erik Hudák')).toBeChecked();
  });
});

describe('DIV-003 AC2: moving the selection to a division', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('DIV-003 AC2: sends the sorted selection and the target; the notice says what moved and the row shows the new division', async () => {
    const server = fakeServer();
    renderScreen();
    fireEvent.click(await boxOf('Peter Novák'));
    fireEvent.click(await boxOf('Mária Kováčová'));
    chooseTarget('Deti do 18');
    fireEvent.click(await enabledMove());

    await waitFor(() => expect(screen.getByText('Presunutí 2 hráči do kategórie Deti do 18.')).toBeInTheDocument());
    expect(server.moves).toHaveLength(1);
    expect(server.moves[0].body).toEqual({ playerIds: ['p1', 'p2'], targetDivisionId: 'd2' });
    expect(server.currentDivisionOf('p1')).toBe('d2');
    expect(screen.queryByRole('region', { name: 'Hromadný presun hráčov' })).toBeNull();
    // The list shows the server's data: the moved player's row carries the new division.
    await waitFor(async () => expect(within(await rowOf('Peter Novák')).getByText('Deti do 18')).toBeInTheDocument());
  });

  it('DIV-003 AC2: a refusal names that nobody moved, keeps the selection and claims no move', async () => {
    fakeServer({ moveAnswer: () => reply(409, { code: 'MATCH_LOCKED', field: 'playerId' }) });
    renderScreen();
    fireEvent.click(await boxOf('Peter Novák'));
    chooseTarget('Deti do 18');
    fireEvent.click(await enabledMove());

    expect(await screen.findByRole('alert')).toHaveTextContent('nikto z vybraných hráčov nebol presunutý');
    expect(within(bar()).getByRole('status')).toHaveTextContent('Vybraný 1 hráč');
    expect(screen.queryByText(/Presunutý 1 hráč/)).toBeNull();
  });

  it('DIV-003 AC2: a locked target asks for the group, and sends it with the move', async () => {
    const server = fakeServer({ groups: () => [{ id: 'g1', name: 'A', locked: true }] });
    renderScreen();
    fireEvent.click(await boxOf('Peter Novák'));
    chooseTarget('Deti do 18');
    const group = await within(bar()).findByRole('combobox', { name: 'Cieľová skupina' });
    const submit = within(bar()).getByRole('button', { name: /Presunúť vybraných/ });
    expect(submit).toBeDisabled();
    fireEvent.change(group, { target: { value: 'g1' } });
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    await waitFor(() => expect(server.moves).toHaveLength(1));
    expect(server.moves[0].body).toEqual({ playerIds: ['p2'], targetDivisionId: 'd2', targetGroupId: 'g1' });
  });

  it('DIV-003 AC2: after a success the focus is on the notice, not on the page body', async () => {
    fakeServer();
    renderScreen();
    fireEvent.click(await boxOf('Peter Novák'));
    chooseTarget('Deti do 18');
    fireEvent.click(await enabledMove());
    const notice = await screen.findByText('Presunutý 1 hráč do kategórie Deti do 18.');
    expect(notice).toHaveAttribute('tabindex', '-1');
    expect(document.activeElement).toBe(notice);
  });

  it('DIV-003 AC2: a move in flight clears the old notice, disables every checkbox, and the notice returns with the answer', async () => {
    fakeServer({
      moveAnswer: async (_call, attempt) => {
        if (attempt === 2) await second.wait;
        return null;
      },
    });
    const second = gate();
    renderScreen();
    fireEvent.click(await boxOf('Peter Novák'));
    chooseTarget('Deti do 18');
    fireEvent.click(await enabledMove());
    await screen.findByText('Presunutý 1 hráč do kategórie Deti do 18.');

    fireEvent.click(await boxOf('Ján Varga'));
    chooseTarget('Muži 18–35');
    fireEvent.click(await enabledMove());
    await waitFor(() => expect(screen.queryByText('Presunutý 1 hráč do kategórie Deti do 18.')).toBeNull());
    expect(await boxOf('Mária Kováčová')).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: 'Vybrať všetkých zobrazených hráčov' })).toBeDisabled();

    second.open();
    await screen.findByText('Presunutý 1 hráč do kategórie Muži 18–35.');
    expect(await boxOf('Mária Kováčová')).toBeEnabled();
  });

  it('DIV-003 AC2: a double click sends one request', async () => {
    const release = gate();
    const server = fakeServer({
      moveAnswer: async () => {
        await release.wait;
        return null;
      },
    });
    renderScreen();
    fireEvent.click(await boxOf('Peter Novák'));
    chooseTarget('Deti do 18');
    const submit = await enabledMove();
    fireEvent.click(submit);
    fireEvent.click(submit);
    release.open();
    await screen.findByText('Presunutý 1 hráč do kategórie Deti do 18.');
    expect(server.moves).toHaveLength(1);
  });

  it('DIV-003 AC2: after a success the division, group and target-group lists are read again', async () => {
    fakeServer();
    const client = renderScreen();
    const spy = vi.spyOn(client, 'invalidateQueries');
    fireEvent.click(await boxOf('Peter Novák'));
    chooseTarget('Deti do 18');
    fireEvent.click(await enabledMove());
    await screen.findByText('Presunutý 1 hráč do kategórie Deti do 18.');
    const keys = spy.mock.calls.map((call) => JSON.stringify(call[0]?.queryKey));
    expect(keys).toContain(JSON.stringify(['admin', 'divisions']));
    expect(keys).toContain(JSON.stringify(['admin', 'groups']));
    expect(keys).toContain(JSON.stringify(['admin', 'players', 'target-groups']));
  });

  it('DIV-014 AC2: a category that has not started takes the players without asking for a group', async () => {
    const { moves } = fakeServer({ groups: () => [{ id: 'g1', name: 'A', locked: false }] });
    renderScreen();
    fireEvent.click(await boxOf('Peter Novák'));
    chooseTarget('Deti do 18');
    fireEvent.click(await enabledMove());
    expect(await screen.findByText('Presunutý 1 hráč do kategórie Deti do 18.')).toBeInTheDocument();
    expect(moves[0]!.body).toEqual({ playerIds: ['p2'], targetDivisionId: 'd2' });
  });
});

describe('DIV-003 AC2: the target changes under the screen', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('DIV-003 AC2: a refusal for the target group reads its groups again, so the group choice appears when another admin has locked it', async () => {
    let locked = false;
    fakeServer({
      groups: () => (locked ? [{ id: 'g1', name: 'A', locked: true }] : []),
      moveAnswer: () => {
        locked = true;
        return reply(400, { code: 'VALIDATION_ERROR', field: 'targetGroupId' });
      },
    });
    renderScreen();
    fireEvent.click(await boxOf('Peter Novák'));
    chooseTarget('Deti do 18');
    fireEvent.click(await enabledMove());
    expect(await screen.findByRole('alert')).toHaveTextContent('Vyberte skupinu znova');
    expect(await within(bar()).findByRole('combobox', { name: 'Cieľová skupina' })).toBeInTheDocument();
  });

  it('DIV-003 AC2: a refusal for a division that is gone reads the division options again', async () => {
    fakeServer({ moveAnswer: () => reply(404, { code: 'NOT_FOUND', field: 'targetDivisionId' }) });
    const client = renderScreen();
    fireEvent.click(await boxOf('Peter Novák'));
    chooseTarget('Deti do 18');
    const spy = vi.spyOn(client, 'invalidateQueries');
    fireEvent.click(await enabledMove());
    expect(await screen.findByRole('alert')).toHaveTextContent('už neexistuje');
    const keys = spy.mock.calls.map((call) => JSON.stringify(call[0]?.queryKey));
    expect(keys).toContain(JSON.stringify(['admin', 'players', 'divisions']));
  });

  it('DIV-003 AC2: a failed groups read says so and can be retried', async () => {
    fakeServer({ groupsFailures: 1 });
    renderScreen();
    fireEvent.click(await boxOf('Peter Novák'));
    chooseTarget('Deti do 18');
    expect(await within(bar()).findByText('Skupiny kategórie sa nepodarilo načítať. Presun nie je možné odoslať.')).toBeInTheDocument();
    expect(within(bar()).getByRole('button', { name: /Presunúť vybraných/ })).toBeDisabled();
    fireEvent.click(within(bar()).getByRole('button', { name: 'Skúsiť znova' }));
    await enabledMove();
    expect(within(bar()).queryByText('Skupiny kategórie sa nepodarilo načítať. Presun nie je možné odoslať.')).toBeNull();
  });
});

describe('DIV-003 AC2 and PLT-001: a lost answer keeps the request id of the same move', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('DIV-003 AC2: the same selection and target after a lost answer send the same request id, and the lists are read again', async () => {
    const server = fakeServer({
      moveAnswer: (_call, attempt) => (attempt === 1 ? new TypeError('Failed to fetch') : null),
    });
    const client = renderScreen();
    fireEvent.click(await boxOf('Peter Novák'));
    chooseTarget('Deti do 18');
    const spy = vi.spyOn(client, 'invalidateQueries');
    fireEvent.click(await enabledMove());
    expect(await screen.findByText(/Odpoveď servera nedorazila/)).toBeInTheDocument();
    const keys = spy.mock.calls.map((call) => JSON.stringify(call[0]?.queryKey));
    expect(keys).toContain(JSON.stringify(['admin', 'divisions']));
    // Same selection, same target: the same request id is sent again.
    fireEvent.click(await enabledMove());
    await waitFor(() => expect(server.moves).toHaveLength(2));
    expect(server.moves[1].requestId).toBe(server.moves[0].requestId);
    await waitFor(() => expect(screen.getByText('Presunutý 1 hráč do kategórie Deti do 18.')).toBeInTheDocument());
  });

  it('DIV-003 AC2: a changed selection after a lost answer gets a new request id', async () => {
    const server = fakeServer({
      moveAnswer: (_call, attempt) => (attempt === 1 ? new TypeError('Failed to fetch') : null),
    });
    renderScreen();
    fireEvent.click(await boxOf('Peter Novák'));
    chooseTarget('Deti do 18');
    fireEvent.click(await enabledMove());
    await screen.findByText(/Odpoveď servera nedorazila/);
    fireEvent.click(await boxOf('Lucia Horváthová'));
    fireEvent.click(await enabledMove());
    await waitFor(() => expect(server.moves).toHaveLength(2));
    expect(server.moves[1].body).toEqual({ playerIds: ['p2', 'p4'], targetDivisionId: 'd2' });
    expect(server.moves[1].requestId).not.toBe(server.moves[0].requestId);
  });
});

describe('DIV-003 AC2: each refusal code has its own text', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it.each([
    ['MATCH_LOCKED', 'playerId', 'odohraný alebo spustený'],
    ['VALIDATION_ERROR', 'playerId', 'nie je aktívny'],
    ['MATCH_LOCKED', 'targetGroupId', 'už nie je vo fáze skupín'],
    ['VALIDATION_ERROR', 'targetGroupId', 'Vyberte skupinu znova'],
    ['NOT_FOUND', 'playerIds', 'už v turnaji nie je'],
    ['NOT_FOUND', 'targetDivisionId', 'už neexistuje'],
    ['INVALID_STATE', 'groupSize', 'menej ako dvoma'],
    ['INVALID_STATE', 'arrived', 'nie je prítomný'],
    // DIV-015 AC7: the category is in the other pool.
    ['INVALID_STATE', 'pool', 'Najprv zmeňte stav hráča (Off / Klub / SSTZ).'],
  ])('DIV-003 AC2: %s on %s says its own reason and that nobody moved', async (code, field, reason) => {
    fakeServer({ moveAnswer: () => reply(409, { code, field }) });
    renderScreen();
    fireEvent.click(await boxOf('Peter Novák'));
    chooseTarget('Deti do 18');
    fireEvent.click(await enabledMove());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(reason);
    expect(alert).toHaveTextContent('nikto z vybraných hráčov nebol presunutý');
  });
});

describe('DIV-003 AC1 and phone layout: the count in Slovak plurals', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('DIV-003 AC1: one, two to four and five or more players each take their own Slovak form', async () => {
    fakeServer();
    renderScreen();
    fireEvent.click(await boxOf('Mária Kováčová'));
    expect(within(bar()).getByRole('status')).toHaveTextContent('Vybraný 1 hráč');
    fireEvent.click(await boxOf('Peter Novák'));
    expect(within(bar()).getByRole('status')).toHaveTextContent('Vybraní 2 hráči');
    fireEvent.click(await boxOf('Ján Varga'));
    fireEvent.click(await boxOf('Lucia Horváthová'));
    fireEvent.click(await boxOf('Tomáš Baláž'));
    expect(within(bar()).getByRole('status')).toHaveTextContent('Vybraných 5 hráčov');
  });
});
