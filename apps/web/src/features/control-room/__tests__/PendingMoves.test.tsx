// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { createLiveClient } from '@/lib/live/client';
import { LiveProvider } from '@/lib/live/provider';
import { FakeSocket, fakeVisibility, refresh } from '@/lib/live/test-support';
import { ControlRoomBoard } from '../ControlRoomBoard';
import type { BoardTable } from '../board-api';
import type { PendingMoves } from '../pending-moves-api';

/**
 * Synthetic tables (Slovak sample names, docs/05-slovak.md): table 1 waits with m2 blocked at its head, table 2 has m3
 * and m4 waiting, table 3 is free. The waiting list refills m9 (on no table yet) into table 3 and swaps m4 ahead of m2.
 */
function makeBoard(): BoardTable[] {
  return [
    {
      id: 't1', label: '1', status: 'free', seq: 10, current: null,
      queue: [{ matchId: 'm2', position: 1, called: false, playerA: 'Mária Kováčová', playerB: 'Lucia Szabová', version: 5 }],
    },
    {
      id: 't2', label: '2', status: 'free', seq: 4, current: null,
      queue: [
        { matchId: 'm3', position: 1, called: false, playerA: 'Ján Varga', playerB: 'Tomáš Baláž', version: 3 },
        { matchId: 'm4', position: 2, called: false, playerA: 'Eva Tóthová', playerB: 'Zuzana Kollárová', version: 8 },
      ],
    },
    { id: 't3', label: '3', status: 'free', seq: 1, current: null, queue: [] },
  ];
}

const VERSION_A = 'a'.repeat(64);
const VERSION_B = 'b'.repeat(64);

function pendingList(overrides: Partial<PendingMoves> = {}): PendingMoves {
  return {
    tapToConfirm: true,
    version: VERSION_A,
    refills: [{ matchId: 'm9', tableId: 't3', queuePosition: 1 }],
    swaps: [{ blockedMatchId: 'm2', readyMatchId: 'm4', tableId: 't1', fromTableId: 't2' }],
    ...overrides,
  };
}

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

interface Confirm {
  body: Record<string, unknown>;
  requestId: string | null;
}

/** Fake server: the board, the flags, the waiting list (`pending()`), its confirm (`answer()`) and the public matches. */
function fakeServer(options: { pending: () => Response; answer?: (body: Record<string, unknown>) => Response }) {
  const confirms: Confirm[] = [];
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const url = new URL(raw, 'http://localhost');
      const method = (init?.method ?? 'GET').toUpperCase();
      calls.push(`${method} ${url.pathname}`);
      if (url.pathname === '/api/admin/tables/board') return reply(200, { tables: makeBoard() });
      if (url.pathname === '/api/admin/flags') return reply(200, { flags: [] });
      if (method === 'GET' && url.pathname === '/api/admin/tables/pending-moves') return options.pending();
      if (method === 'POST' && url.pathname === '/api/admin/tables/pending-moves/confirm') {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        confirms.push({ body, requestId: new Headers(init?.headers).get('X-Request-ID') });
        return (options.answer ?? (() => reply(200, { refills: [], swaps: [], called: [], affectedTableIds: [] })))(body);
      }
      if (url.pathname === '/api/admin/play/matches') {
        return reply(200, {
          matches: [
            {
              id: 'm9', stage: 'group', round: 2, status: 'scheduled', called: false,
              playerA: { id: 'p1', name: 'Martin Kováč' }, playerB: { id: 'p2', name: 'Andrej Lukáč' },
              sets: [], setsWonA: null, setsWonB: null, winnerId: null, tableLabel: null,
              divisionId: 'd1', divisionName: 'Muži 18–35', groupName: 'A',
            },
          ],
          total: 1, limit: 100, offset: 0,
        });
      }
      return reply(404, { code: 'NOT_FOUND' });
    }),
  );
  return {
    confirms: () => confirms,
    count: (call: string) => calls.filter((c) => c === call).length,
  };
}

function renderBoard(loadTable?: Parameters<typeof createLiveClient>[0]['loadTable']) {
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
}

const PANEL = 'Doplnenie a výmeny radov';
const panel = () => screen.getByRole('region', { name: PANEL });
const confirmButton = () => within(panel()).getByRole('button', { name: 'Potvrdiť priradenie' });

describe('TAB-003 AC4: tap-to-confirm on the control room board', () => {
  beforeEach(() => {
    FakeSocket.all = [];
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('TAB-003 AC4: with tap-to-confirm off, the board shows nothing new', async () => {
    const server = fakeServer({ pending: () => reply(200, pendingList({ tapToConfirm: false, refills: [], swaps: [] })) });
    renderBoard();
    await screen.findByRole('listitem', { name: 'Stôl 3' });
    await waitFor(() => expect(server.count('GET /api/admin/tables/pending-moves')).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('region', { name: PANEL })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Potvrdiť priradenie' })).not.toBeInTheDocument();
  });

  it('TAB-003 AC4: while the list cannot be read, the mode is unknown and nothing new is shown', async () => {
    fakeServer({ pending: () => reply(500, { code: 'INTERNAL_ERROR' }) });
    renderBoard();
    await screen.findByRole('listitem', { name: 'Stôl 3' });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('region', { name: PANEL })).not.toBeInTheDocument();
  });

  it('TAB-003 AC4: with tap-to-confirm on, the waiting refills and swaps are listed as one list with names and tables', async () => {
    fakeServer({ pending: () => reply(200, pendingList()) });
    renderBoard();
    const list = await screen.findByRole('list', { name: 'Doplnenie a výmeny radov, ktoré čakajú na potvrdenie' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    // The refilled match is on no table yet: its names come from the public matches list.
    await waitFor(() => expect(rows[0]).toHaveTextContent('Martin Kováč proti Andrej Lukáč'));
    expect(rows[0]).toHaveTextContent('Doplniť do radu stola 3 · 1. miesto');
    expect(rows[1]).toHaveTextContent('Eva Tóthová proti Zuzana Kollárová');
    expect(rows[1]).toHaveTextContent('Ide prvý na stole 1 (zo stola 2) namiesto zápasu Mária Kováčová proti Lucia Szabová');
    expect(panel()).toHaveTextContent('2 ZMENY');
    expect(confirmButton()).toBeEnabled();
  });

  it('TAB-003 AC4: with tap-to-confirm on and nothing waiting, the panel says so and offers no confirm', async () => {
    fakeServer({ pending: () => reply(200, pendingList({ refills: [], swaps: [] })) });
    renderBoard();
    expect(await screen.findByRole('region', { name: PANEL })).toHaveTextContent('Nič nečaká na potvrdenie');
    expect(within(panel()).queryByRole('button', { name: 'Potvrdiť priradenie' })).not.toBeInTheDocument();
  });

  it('TAB-003 AC4: confirming sends the version with a request id, then reads the list and the board again', async () => {
    let list = pendingList();
    const server = fakeServer({
      pending: () => reply(200, list),
      answer: () => {
        list = pendingList({ version: VERSION_B, refills: [], swaps: [] });
        return reply(200, { refills: [], swaps: [], called: [], affectedTableIds: ['t1', 't2', 't3'] });
      },
    });
    renderBoard();
    await screen.findByRole('list', { name: 'Doplnenie a výmeny radov, ktoré čakajú na potvrdenie' });
    const boardBefore = server.count('GET /api/admin/tables/board');
    fireEvent.click(confirmButton());
    await waitFor(() => expect(server.confirms()).toHaveLength(1));
    expect(server.confirms()[0].body).toEqual({ version: VERSION_A });
    expect(server.confirms()[0].requestId).toBeTruthy();
    expect(await within(panel()).findByText('Nič nečaká na potvrdenie')).toBeInTheDocument();
    await waitFor(() => expect(server.count('GET /api/admin/tables/board')).toBeGreaterThan(boardBefore));
    expect(within(panel()).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('TAB-003 AC4: a list that changed since is refused, its message is shown and the list is shown again', async () => {
    let list = pendingList();
    const server = fakeServer({
      pending: () => reply(200, list),
      answer: () => {
        list = pendingList({ version: VERSION_B, swaps: [] });
        return reply(409, { code: 'STALE_VERSION', field: 'version' });
      },
    });
    renderBoard();
    await screen.findByRole('list', { name: 'Doplnenie a výmeny radov, ktoré čakajú na potvrdenie' });
    const before = server.count('GET /api/admin/tables/pending-moves');
    fireEvent.click(confirmButton());
    expect(await within(panel()).findByRole('alert')).toHaveTextContent(
      'Zoznam sa medzitým zmenil. Načítal sa znova; skontroluj ho a potvrď znova.',
    );
    await waitFor(() => expect(server.count('GET /api/admin/tables/pending-moves')).toBeGreaterThan(before));
    await waitFor(() => expect(panel()).toHaveTextContent('1 ZMENA'));
    // The next confirm sends the version of the list read again.
    await waitFor(() => expect(confirmButton()).toBeEnabled());
    fireEvent.click(confirmButton());
    await waitFor(() => expect(server.confirms()).toHaveLength(2));
    expect(server.confirms()[1].body).toEqual({ version: VERSION_B });
  });

  it('TAB-003 AC4: another refusal is shown by its code, translated, and the list stays', async () => {
    fakeServer({
      pending: () => reply(200, pendingList()),
      answer: () => reply(500, { code: 'INTERNAL_ERROR' }),
    });
    renderBoard();
    await screen.findByRole('list', { name: 'Doplnenie a výmeny radov, ktoré čakajú na potvrdenie' });
    fireEvent.click(confirmButton());
    expect(await within(panel()).findByRole('alert')).toHaveTextContent('Zoznam sa nepodarilo potvrdiť.');
    expect(within(panel()).getAllByRole('listitem')).toHaveLength(2);
  });

  it('TAB-003 AC4: a live change of a table reads the waiting list again', async () => {
    let list = pendingList({ swaps: [] });
    const server = fakeServer({ pending: () => reply(200, list) });
    const seqs = new Map(makeBoard().map((t) => [t.id, t.seq]));
    renderBoard(async (id) => ({ seq: seqs.get(id) ?? 0, score: null }));
    await screen.findByRole('list', { name: 'Doplnenie a výmeny radov, ktoré čakajú na potvrdenie' });
    expect(panel()).toHaveTextContent('1 ZMENA');

    await waitFor(() => expect(FakeSocket.all.length).toBeGreaterThan(0));
    const socket = FakeSocket.all[FakeSocket.all.length - 1];
    socket.open();
    await waitFor(() => expect(socket.subscribes()).toEqual(expect.arrayContaining(['t1', 't2', 't3'])));
    for (const id of ['t1', 't2', 't3']) socket.ack(id);
    await new Promise((r) => setTimeout(r, 1_200));
    const before = server.count('GET /api/admin/tables/pending-moves');

    list = pendingList();
    seqs.set('t2', 5);
    socket.event(refresh('t2', 5, 'match'));
    await waitFor(() => expect(server.count('GET /api/admin/tables/pending-moves')).toBeGreaterThan(before), { timeout: 8_000 });
    await waitFor(() => expect(panel()).toHaveTextContent('2 ZMENY'), { timeout: 8_000 });
  }, 20_000);
});
