// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { createLiveClient, type LiveTableLoader } from '@/lib/live/client';
import { LiveProvider } from '@/lib/live/provider';
import { FakeSocket, fakeVisibility, refresh, score } from '@/lib/live/test-support';
import type { LiveTableEntry } from '@/lib/live/protocol';
import { ControlRoomBoard } from '../ControlRoomBoard';
import type { BoardTable } from '../board-api';

/** Synthetic tables (Slovak sample names, docs/05-slovak.md): one playing, one with a queue, one free, one out. */
function makeBoard(): BoardTable[] {
  return [
    {
      id: 't1',
      label: '1',
      status: 'in_play',
      seq: 10,
      current: {
        matchId: 'm1',
        status: 'in_play',
        playerA: 'Jozef Horváth',
        playerB: 'Peter Novák',
        bestOf: 3,
        sets: [1, 0],
        points: [4, 2],
        setIndex: 1,
        server: 'A',
        timeoutEndsAt: null,
        version: 1,
      },
      queue: [
        { matchId: 'm2', position: 1, called: true, playerA: 'Mária Kováčová', playerB: 'Lucia Szabová', version: 1 },
      ],
    },
    {
      id: 't2',
      label: '2',
      status: 'free',
      seq: 4,
      current: null,
      queue: [
        { matchId: 'm3', position: 1, called: false, playerA: 'Ján Varga', playerB: 'Tomáš Baláž', version: 1 },
        { matchId: 'm4', position: 2, called: false, playerA: 'Eva Tóthová', playerB: 'Zuzana Kollárová', version: 1 },
      ],
    },
    { id: 't3', label: '3', status: 'free', seq: 1, current: null, queue: [] },
    { id: 't4', label: '4', status: 'out_of_service', seq: 2, current: null, queue: [] },
  ];
}

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Fake server: answers the board route with whatever `answer()` gives at the time of the call. */
function fakeServer(answer: () => Response | Promise<Response>) {
  const calls: string[] = [];
  const m = vi.fn(async (input: string | URL | Request) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw, 'http://localhost');
    calls.push(url.pathname);
    if (url.pathname === '/api/admin/tables/board') return answer();
    // The flags list on the board (TAB-006 item 2) has its own tests (IssueFlagsPanel.test.tsx).
    if (url.pathname === '/api/admin/flags') return reply(200, { flags: [] });
    return reply(404, { code: 'NOT_FOUND' });
  });
  vi.stubGlobal('fetch', m);
  return {
    boardCalls: () => calls.filter((p) => p === '/api/admin/tables/board').length,
    flagsCalls: () => calls.filter((p) => p === '/api/admin/flags').length,
  };
}

function renderBoard(loadTable?: LiveTableLoader) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const live = createLiveClient({
    queryClient,
    loadTable,
    url: 'ws://test.invalid/ws',
    createSocket: (url) => new FakeSocket(url),
    visibility: fakeVisibility(),
    online: { subscribe: () => () => undefined },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <LiveProvider client={live}>
        <ControlRoomBoard />
      </LiveProvider>
    </QueryClientProvider>,
  );
  return { queryClient, live };
}

const card = (label: string) => screen.getByRole('listitem', { name: `Stôl ${label}` });
const lastSocket = () => FakeSocket.all[FakeSocket.all.length - 1];

/** Opens the socket and acknowledges every table, as the hub does. */
async function connect(ids: string[]) {
  await waitFor(() => expect(FakeSocket.all.length).toBeGreaterThan(0));
  const socket = lastSocket();
  socket.open();
  await waitFor(() => expect(socket.subscribes()).toEqual(expect.arrayContaining(ids)));
  for (const id of ids) socket.ack(id);
  return socket;
}

describe('TAB-006 AC1: the control room board', () => {
  beforeEach(() => {
    FakeSocket.all = [];
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('TAB-006 AC1: shows a loading state while the board is read', async () => {
    let release: (r: Response) => void = () => undefined;
    fakeServer(() => new Promise<Response>((resolve) => (release = resolve)));
    renderBoard();
    expect(await screen.findByRole('status')).toHaveTextContent('Načítavam stoly…');
    release(reply(200, { tables: makeBoard() }));
    expect(await screen.findByRole('listitem', { name: 'Stôl 1' })).toBeInTheDocument();
  });

  it('TAB-006 AC1: every table shows its status, the live match and the next match of its queue', async () => {
    fakeServer(() => reply(200, { tables: makeBoard() }));
    renderBoard();
    await screen.findByRole('listitem', { name: 'Stôl 1' });

    const playing = card('1');
    expect(playing).toHaveTextContent('NAŽIVO');
    expect(playing).toHaveTextContent('Jozef Horváth proti Peter Novák');
    expect(playing).toHaveTextContent('1 — 0');
    expect(playing).toHaveTextContent('SET 2 · 4 : 2');

    const queued = card('2');
    expect(queued).toHaveTextContent('NASLEDUJE');
    expect(queued).toHaveTextContent('Ján Varga proti Tomáš Baláž');

    expect(card('3')).toHaveTextContent('VOĽNÝ');
    expect(card('3')).toHaveTextContent('Pripravený na priradenie');
    expect(card('4')).toHaveTextContent('MIMO PREVÁDZKY');
    expect(card('4')).toHaveTextContent('Stôl je mimo prevádzky');

    expect(screen.getByText('1 ZÁPAS PREBIEHA')).toBeInTheDocument();
    expect(screen.getByText('3 ZÁPASY V RADE')).toBeInTheDocument();
  });

  it("TAB-006 AC1: the queue panel lists each table's queue in queue order with its table and the called mark", async () => {
    fakeServer(() => reply(200, { tables: makeBoard() }));
    renderBoard();
    const list = await screen.findByRole('list', { name: 'Rad zápasov všetkých stolov' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('Mária Kováčová proti Lucia Szabová');
    expect(rows[0]).toHaveTextContent('Stôl 1 · Hráči vyvolaní');
    expect(rows[1]).toHaveTextContent('01');
    expect(rows[1]).toHaveTextContent('Ján Varga proti Tomáš Baláž');
    expect(rows[1]).toHaveTextContent('Stôl 2');
    expect(rows[1]).not.toHaveTextContent('vyvolaní');
    expect(rows[2]).toHaveTextContent('02');
    expect(rows[2]).toHaveTextContent('Eva Tóthová proti Zuzana Kollárová');
  });

  it('TAB-001 AC2: every card offers the out-of-service control for its state (TAB-006 AC3)', async () => {
    fakeServer(() => reply(200, { tables: makeBoard() }));
    renderBoard();
    await screen.findByRole('listitem', { name: 'Stôl 1' });
    for (const label of ['1', '2', '3']) {
      expect(within(card(label)).getByRole('button', { name: 'Mimo prevádzky' })).toBeInTheDocument();
    }
    expect(within(card('4')).getByRole('button', { name: 'Vrátiť do prevádzky' })).toBeInTheDocument();
    expect(within(card('4')).queryByRole('button', { name: 'Mimo prevádzky' })).not.toBeInTheDocument();
  });

  it('TAB-006 AC1: a board with no tables shows the empty state, not an error', async () => {
    fakeServer(() => reply(200, { tables: [] }));
    renderBoard();
    expect(await screen.findByText('Zatiaľ žiadne stoly')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('TAB-006 AC1: a failed load shows an error with a retry, never an empty board', async () => {
    let fail = true;
    fakeServer(() => (fail ? reply(500, { code: 'INTERNAL_ERROR' }) : reply(200, { tables: makeBoard() })));
    renderBoard();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Stoly sa nepodarilo načítať');
    expect(screen.queryByText('Zatiaľ žiadne stoly')).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Stoly' })).not.toBeInTheDocument();
    fail = false;
    fireEvent.click(within(alert).getByRole('button', { name: 'Skúsiť znova' }));
    expect(await screen.findByRole('listitem', { name: 'Stôl 1' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('TAB-006 AC1: a broken answer is an error too, not an empty board', async () => {
    fakeServer(() => reply(200, { nothing: true }));
    renderBoard();
    expect(await screen.findByRole('alert')).toHaveTextContent('Stoly sa nepodarilo načítať');
    expect(screen.queryByText('Zatiaľ žiadne stoly')).not.toBeInTheDocument();
  });

  it('TAB-006 AC1: follows every table on the board through the live socket', async () => {
    fakeServer(() => reply(200, { tables: makeBoard() }));
    renderBoard();
    await screen.findByRole('listitem', { name: 'Stôl 1' });
    await waitFor(() => expect(FakeSocket.all.length).toBeGreaterThan(0));
    lastSocket().open();
    await waitFor(() => expect(lastSocket().subscribes().sort()).toEqual(['t1', 't2', 't3', 't4']));
  });

  it('TAB-006 AC1: a score event of the match in play updates its card at once, without reading the board again', async () => {
    const server = fakeServer(() => reply(200, { tables: makeBoard() }));
    renderBoard();
    await screen.findByRole('listitem', { name: 'Stôl 1' });
    const socket = await connect(['t1', 't2', 't3', 't4']);
    const before = server.boardCalls();
    socket.event(score('t1', 11, { match: 'm1', sets: [1, 1], points: [0, 0], setIndex: 2 }));
    await waitFor(() => expect(card('1')).toHaveTextContent('1 — 1'));
    expect(card('1')).toHaveTextContent('SET 3 · 0 : 0');
    socket.event(score('t1', 12, { match: 'm1', sets: [1, 1], points: [1, 0], setIndex: 2 }));
    await waitFor(() => expect(card('1')).toHaveTextContent('SET 3 · 1 : 0'));
    await new Promise((r) => setTimeout(r, 400));
    expect(server.boardCalls()).toBe(before);
  });

  it('TAB-006 AC1: a queue change on a table reads the board again and shows the new queue', async () => {
    let board = makeBoard();
    const server = fakeServer(() => reply(200, { tables: board }));
    // The table loader (the snapshot route) answers with the sequence number the server holds now.
    const seqs = new Map(board.map((t) => [t.id, t.seq]));
    const loadTable: LiveTableLoader = async (id) => {
      const table = board.find((t) => t.id === id);
      const c = table?.current;
      const entry: LiveTableEntry = {
        seq: seqs.get(id) ?? 0,
        score: c
          ? {
              match: c.matchId,
              sets: [c.sets[0], c.sets[1]],
              points: [c.points[0], c.points[1]],
              server: c.server,
              setIndex: c.setIndex,
              timeoutEndsAt: c.timeoutEndsAt,
            }
          : null,
      };
      return entry;
    };
    renderBoard(loadTable);
    await screen.findByRole('listitem', { name: 'Stôl 3' });
    const socket = await connect(['t1', 't2', 't3', 't4']);
    await new Promise((r) => setTimeout(r, 1_200));
    const before = server.boardCalls();

    board = makeBoard().map((t) =>
      t.id === 't3'
        ? {
            ...t,
            seq: 2,
            queue: [{ matchId: 'm9', position: 1, called: false, playerA: 'Martin Kováč', playerB: 'Andrej Lukáč', version: 1 }],
          }
        : t,
    );
    seqs.set('t3', 2);
    socket.event(refresh('t3', 2, 'queue'));

    await waitFor(() => expect(server.boardCalls()).toBeGreaterThan(before), { timeout: 8_000 });
    await waitFor(() => expect(card('3')).toHaveTextContent('Martin Kováč proti Andrej Lukáč'), { timeout: 8_000 });
    expect(card('3')).toHaveTextContent('NASLEDUJE');
  }, 20_000);

  it("TAB-006 AC1: the live match shows each player's cards and used timeout beside their name (#1239)", async () => {
    const board = makeBoard();
    board[0]!.current = {
      ...board[0]!.current!,
      cards: { A: { yellow: true, red: false }, B: { yellow: false, red: false } },
      timeoutUsed: { A: false, B: true },
    };
    fakeServer(() => reply(200, { tables: board }));
    renderBoard();
    await screen.findByRole('listitem', { name: 'Stôl 1' });
    const playing = card('1');
    const yellow = within(playing).getAllByRole('img', { name: 'Žltá karta' });
    expect(yellow).toHaveLength(1);
    expect(within(playing).queryByRole('img', { name: 'Červená karta' })).not.toBeInTheDocument();
    const timeout = within(playing).getAllByRole('img', { name: 'Oddychový čas využitý' });
    expect(timeout).toHaveLength(1);
    // Each mark stands beside its own player: the yellow card after player A, the timeout after player B.
    const html = playing.querySelector('strong')!.innerHTML;
    expect(html.indexOf('Jozef Horváth')).toBeLessThan(html.indexOf('Žltá karta'));
    expect(html.indexOf('Žltá karta')).toBeLessThan(html.indexOf('Peter Novák'));
    expect(html.indexOf('Peter Novák')).toBeLessThan(html.indexOf('Oddychový čas využitý'));
    // The queued match on another card carries no marks.
    expect(card('2').querySelectorAll('.player-marks')).toHaveLength(0);
  });

  it('TAB-006 AC1: a card given during the match (a match refresh) reads the board again and shows the card (#1239)', async () => {
    let board = makeBoard();
    const server = fakeServer(() => reply(200, { tables: board }));
    const seqs = new Map(board.map((t) => [t.id, t.seq]));
    const loadTable: LiveTableLoader = async (id) => {
      const c = board.find((t) => t.id === id)?.current;
      return {
        seq: seqs.get(id) ?? 0,
        score: c
          ? { match: c.matchId, sets: [c.sets[0]!, c.sets[1]!], points: [c.points[0]!, c.points[1]!], server: c.server, setIndex: c.setIndex, timeoutEndsAt: c.timeoutEndsAt }
          : null,
      };
    };
    renderBoard(loadTable);
    await screen.findByRole('listitem', { name: 'Stôl 1' });
    expect(within(card('1')).queryByRole('img', { name: 'Červená karta' })).not.toBeInTheDocument();
    const socket = await connect(['t1', 't2', 't3', 't4']);
    await new Promise((r) => setTimeout(r, 1_200));
    const before = server.boardCalls();

    board = makeBoard().map((t) =>
      t.id === 't1' && t.current
        ? { ...t, seq: 11, current: { ...t.current, cards: { A: { yellow: false, red: false }, B: { yellow: true, red: false } } } }
        : t,
    );
    seqs.set('t1', 11);
    socket.event(refresh('t1', 11, 'match'));

    await waitFor(() => expect(server.boardCalls()).toBeGreaterThan(before), { timeout: 8_000 });
    await waitFor(() => expect(within(card('1')).getByRole('img', { name: 'Žltá karta' })).toBeInTheDocument(), { timeout: 8_000 });
  }, 20_000);

  it('TAB-006 AC2: the board lists the open flags, and a table event (a flag raised or resolved) reads them again', async () => {
    const server = fakeServer(() => reply(200, { tables: makeBoard() }));
    const seqs = new Map(makeBoard().map((t) => [t.id, t.seq]));
    renderBoard(async (id) => ({ seq: seqs.get(id) ?? 0, score: null }));
    await screen.findByRole('listitem', { name: 'Stôl 3' });
    expect(await screen.findByRole('region', { name: 'Hlásenia rozhodcov' })).toHaveTextContent('Žiadne hlásenia');
    const socket = await connect(['t1', 't2', 't3', 't4']);
    await new Promise((r) => setTimeout(r, 1_200));
    const before = server.flagsCalls();
    seqs.set('t3', 2);
    socket.event(refresh('t3', 2, 'table'));
    await waitFor(() => expect(server.flagsCalls()).toBeGreaterThan(before), { timeout: 8_000 });
  }, 20_000);

  it('TAB-006 AC1: while the live socket is down the board is read every 3 seconds and says so', async () => {
    const server = fakeServer(() => reply(200, { tables: makeBoard() }));
    renderBoard();
    await screen.findByRole('listitem', { name: 'Stôl 1' });
    // The socket is wanted (tables are followed) but never opens.
    await waitFor(() => expect(FakeSocket.all.length).toBeGreaterThan(0));
    expect(await screen.findByText(/Živé spojenie je prerušené/)).toBeInTheDocument();
    const before = server.boardCalls();
    await waitFor(() => expect(server.boardCalls()).toBeGreaterThan(before), { timeout: 5_000 });
  }, 10_000);

  it('TAB-006 AC1: a failed reload keeps the last board and says it may be out of date', async () => {
    let fail = false;
    fakeServer(() => (fail ? reply(500, { code: 'INTERNAL_ERROR' }) : reply(200, { tables: makeBoard() })));
    const { queryClient } = renderBoard();
    await screen.findByRole('listitem', { name: 'Stôl 1' });
    fail = true;
    await queryClient.refetchQueries({ queryKey: ['admin', 'control-room', 'board'] });
    expect(await screen.findByText(/Posledná aktualizácia zlyhala/)).toBeInTheDocument();
    expect(card('1')).toHaveTextContent('Jozef Horváth proti Peter Novák');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
