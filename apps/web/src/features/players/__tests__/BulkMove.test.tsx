// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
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

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

interface MoveCall {
  body: Record<string, unknown>;
  requestId: string | null;
}

/**
 * Fake server for the bulk move: the list (filtered by `q` and `divisionId`, as the server does), the public tournament,
 * the groups of a division and `POST /api/admin/divisions/move-players`. `moveAnswer` decides each move's answer.
 */
function fakeServer(opts: {
  players?: typeof PLAYERS;
  lockedGroups?: boolean;
  moveAnswer?: (call: MoveCall, attempt: number) => Response | Error | null;
} = {}) {
  let db = (opts.players ?? PLAYERS).map((p) => ({ ...p }));
  const moves: MoveCall[] = [];
  const m = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw, 'http://localhost');
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = new Headers(init?.headers);
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    if (url.pathname === '/api/public/tournament') return reply(200, { name: 'Rally Open', date: '2026-12-29', venue: 'Bratislava', divisions: DIVISIONS });
    if (url.pathname === '/api/admin/players' && method === 'GET') {
      const q = url.searchParams.get('q');
      const divisionId = url.searchParams.get('divisionId');
      const fold = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
      const list = db.filter((p) => (!divisionId || p.divisionId === divisionId) && (!q || fold(p.name).includes(fold(q))));
      return reply(200, { players: list.map((p) => ({ ...p, phone: null, email: null, personalTokenHash: 'hash-not-real', divisionManual: false, isDuplicate: false, createdAt: '2026-12-01', updatedAt: '2026-12-01' })) });
    }
    if (url.pathname === '/api/admin/divisions/d2/groups' && method === 'GET') {
      return reply(200, opts.lockedGroups ? [{ id: 'g1', name: 'A', locked: true, pinned: false, members: [] }] : []);
    }
    if (url.pathname === '/api/admin/divisions/d1/groups' && method === 'GET') return reply(200, []);
    if (url.pathname === '/api/admin/divisions/move-players' && method === 'POST') {
      const call: MoveCall = { body, requestId: headers.get('X-Request-ID') };
      moves.push(call);
      const answer = opts.moveAnswer ? opts.moveAnswer(call, moves.length) : null;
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
    currentDivisionOf: (id: string) => db.find((p) => p.id === id)?.divisionId ?? null,
    /** Takes a player off the tournament, as a background change would. */
    remove: (id: string) => {
      db = db.filter((p) => p.id !== id);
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

/** Waits until the bar's move button can be pressed (its target groups have been read). */
async function enabledMove() {
  const button = within(bar()).getByRole('button', { name: /Presunúť vybraných/ });
  await waitFor(() => expect(button).toBeEnabled());
  return button;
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

describe('DIV-003 AC1: the selection of players for a bulk move', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('DIV-003 AC1: the count includes a selected player a filter hides, and the selection survives the filter', async () => {
    fakeServer();
    renderScreen();
    fireEvent.click(await boxOf('Mária Kováčová'));
    fireEvent.click(await boxOf('Peter Novák'));
    expect(within(bar()).getByRole('status')).toHaveTextContent('Vybraní 2 hráči');

    fireEvent.change(screen.getByLabelText('Hľadať hráča podľa mena'), { target: { value: 'Ján' } });
    await waitFor(() => expect(screen.queryByText('Mária Kováčová')).toBeNull());
    expect(within(bar()).getByRole('status')).toHaveTextContent('Vybraní 2 hráči');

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
    // The tournament loses Ján (withdrawn from the list); the next background read drops him from the selection.
    server.remove('p3');
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['admin', 'players'] });
    });
    await waitFor(() => expect(within(bar()).getByRole('status')).toHaveTextContent('Vybraný 1 hráč'));
  });
});

describe('DIV-003 AC2: moving the selection to a division', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('DIV-003 AC2: sends the sorted selection and the target, then shows the server data and an empty selection', async () => {
    const server = fakeServer();
    renderScreen();
    fireEvent.click(await boxOf('Peter Novák'));
    fireEvent.click(await boxOf('Mária Kováčová'));
    fireEvent.change(within(bar()).getByRole('combobox', { name: 'Presunúť vybraných hráčov do' }), { target: { value: 'd2' } });
    fireEvent.click(await enabledMove());

    await waitFor(() => expect(screen.getByText('Presunutí 2 hráči do kategórie Deti do 18.')).toBeInTheDocument());
    expect(server.moves).toHaveLength(1);
    expect(server.moves[0].body).toEqual({ playerIds: ['p1', 'p2'], targetDivisionId: 'd2' });
    expect(server.currentDivisionOf('p1')).toBe('d2');
    expect(screen.queryByRole('region', { name: 'Hromadný presun hráčov' })).toBeNull();
  });

  it('DIV-003 AC2: a refusal names that nobody moved, keeps the selection and claims no move', async () => {
    fakeServer({
      moveAnswer: () => reply(409, { code: 'MATCH_LOCKED', field: 'playerId' }),
    });
    renderScreen();
    fireEvent.click(await boxOf('Peter Novák'));
    fireEvent.change(within(bar()).getByRole('combobox', { name: 'Presunúť vybraných hráčov do' }), { target: { value: 'd2' } });
    fireEvent.click(await enabledMove());

    expect(await screen.findByRole('alert')).toHaveTextContent('nikto z vybraných hráčov nebol presunutý');
    expect(within(bar()).getByRole('status')).toHaveTextContent('Vybraný 1 hráč');
    expect(screen.queryByText(/Presunutý 1 hráč/)).toBeNull();
  });

  it('DIV-003 AC2: a locked target asks for the group, and sends it with the move', async () => {
    const server = fakeServer({ lockedGroups: true });
    renderScreen();
    fireEvent.click(await boxOf('Peter Novák'));
    fireEvent.change(within(bar()).getByRole('combobox', { name: 'Presunúť vybraných hráčov do' }), { target: { value: 'd2' } });
    const submit = within(bar()).getByRole('button', { name: /Presunúť vybraných/ });
    const group = await within(bar()).findByRole('combobox', { name: 'Cieľová skupina' });
    expect(submit).toBeDisabled();
    fireEvent.change(group, { target: { value: 'g1' } });
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    await waitFor(() => expect(server.moves).toHaveLength(1));
    expect(server.moves[0].body).toEqual({ playerIds: ['p2'], targetDivisionId: 'd2', targetGroupId: 'g1' });
  });
});

describe('DIV-003 AC2 and PLT-001: a lost answer keeps the request id of the same move', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('DIV-003 AC2: the same selection and target after a lost answer send the same request id; a changed selection a new one', async () => {
    const server = fakeServer({
      moveAnswer: (_call, attempt) => (attempt === 1 ? new TypeError('Failed to fetch') : null),
    });
    renderScreen();
    fireEvent.click(await boxOf('Peter Novák'));
    fireEvent.change(within(bar()).getByRole('combobox', { name: 'Presunúť vybraných hráčov do' }), { target: { value: 'd2' } });
    const submit = () => fireEvent.click(within(bar()).getByRole('button', { name: /Presunúť vybraných/ }));
    await enabledMove();

    submit();
    expect(await screen.findByText(/Odpoveď servera nedorazila/)).toBeInTheDocument();
    // Same selection, same target: the same request id is sent again.
    submit();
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
    fireEvent.change(within(bar()).getByRole('combobox', { name: 'Presunúť vybraných hráčov do' }), { target: { value: 'd2' } });
    fireEvent.click(await enabledMove());
    await screen.findByText(/Odpoveď servera nedorazila/);
    fireEvent.click(await boxOf('Lucia Horváthová'));
    fireEvent.click(await enabledMove());
    await waitFor(() => expect(server.moves).toHaveLength(2));
    expect(server.moves[1].body).toEqual({ playerIds: ['p2', 'p4'], targetDivisionId: 'd2' });
    expect(server.moves[1].requestId).not.toBe(server.moves[0].requestId);
  });
});

describe('DIV-003 AC1 and phone layout: the count in Slovak plurals', () => {
  beforeEach(() => vi.clearAllMocks());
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
