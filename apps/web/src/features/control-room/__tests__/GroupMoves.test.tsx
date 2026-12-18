// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { createLiveClient } from '@/lib/live/client';
import { LiveProvider } from '@/lib/live/provider';
import { FakeSocket, fakeVisibility } from '@/lib/live/test-support';
import { ControlRoomBoard } from '../ControlRoomBoard';
import type { BoardTable } from '../board-api';

/**
 * Synthetic tables (Slovak sample names, docs/05-slovak.md), each match with its own version (#902): table 1 plays
 * m1 with m2 called behind it, table 2 has m3 and m4 waiting, table 3 is free, table 4 is out of service.
 */
function makeBoard(): BoardTable[] {
  const g = (id: string, name: string, tableId: string, matchesLeft: number, started = false, shared = false) => ({
    id, name, divisionId: 'd1', divisionName: 'Muži 18–35', matchesLeft, started, tableId, shared,
  });
  const board: BoardTable[] = [
    {
      id: 't1', label: '1', status: 'in_play', seq: 10,
      current: { matchId: 'm1', status: 'in_play', playerA: 'Jozef Horváth', playerB: 'Peter Novák', bestOf: 3, sets: [1, 0], points: [4, 2], setIndex: 1, server: 'A', timeoutEndsAt: null, version: 12 },
      queue: [{ matchId: 'm2', position: 2, called: true, playerA: 'Mária Kováčová', playerB: 'Lucia Szabová', version: 5 }],
    },
    {
      id: 't2', label: '2', status: 'free', seq: 4, current: null,
      queue: [
        { matchId: 'm3', position: 1, called: false, playerA: 'Ján Varga', playerB: 'Tomáš Baláž', version: 3 },
        { matchId: 'm4', position: 2, called: false, playerA: 'Eva Tóthová', playerB: 'Zuzana Kollárová', version: 8 },
      ],
    },
    { id: 't3', label: '3', status: 'free', seq: 1, current: null, queue: [] },
    { id: 't4', label: '4', status: 'out_of_service', seq: 2, current: null, queue: [] },
  ];
  // t1 plays A (started, shared with t3) then B; t2 plays C.
  board[0].groups = [g('gA', 'A', 't1', 5, true, true), g('gB', 'B', 't1', 6)];
  board[1].groups = [g('gC', 'C', 't2', 3)];
  board[2].groups = [g('gA', 'A', 't1', 5, true, true)];
  board[3].groups = [];
  return board;
}

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

interface Change {
  body: Record<string, unknown>;
  requestId: string | null;
}

/** Fake server: the board, the flags, and `POST /api/admin/tables/group-moves` answered by `answer()`. */
function fakeServer(answer: (body: Record<string, unknown>) => Response | Promise<Response>) {
  const changes: Change[] = [];
  let boardReads = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const url = new URL(raw, 'http://localhost');
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.pathname === '/api/admin/tables/board') {
        boardReads += 1;
        return reply(200, { tables: makeBoard() });
      }
      if (url.pathname === '/api/admin/flags') return reply(200, { flags: [] });
      if (method === 'POST' && url.pathname === '/api/admin/tables/group-moves') {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        changes.push({ body, requestId: new Headers(init?.headers).get('X-Request-ID') });
        return answer(body);
      }
      return reply(404, { code: 'NOT_FOUND' });
    }),
  );
  return { changes: () => changes, boardReads: () => boardReads };
}

const ok = () => reply(200, { changed: true, groupId: 'gB', tableId: 't3', affectedTableIds: ['t1', 't3'] });

function renderBoard() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const live = createLiveClient({
    queryClient,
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

const groupList = () => screen.getByRole('list', { name: 'Skupiny všetkých stolov v poradí hrania' });
const groupRowsText = () => within(groupList()).getAllByRole('listitem').map((row) => row.querySelector('strong')?.textContent + ' | ' + row.querySelector('span:not(.admin-queue-index)')?.textContent);
const groupRow = (name: string, table: string) =>
  within(groupList()).getAllByRole('listitem').find((row) => row.textContent?.includes(name) && row.textContent?.includes(`Stôl ${table} ·`)) as HTMLElement;
const select = (name: string, table: string) => within(groupRow(name, table)).getByRole('combobox', { name: `Presunúť skupinu ${name} na stôl` });
const card = (label: string) => screen.getByRole('listitem', { name: `Stôl ${label}` });

async function ready() {
  renderBoard();
  await screen.findByRole('list', { name: 'Skupiny všetkých stolov v poradí hrania' });
}

describe('TAB-007: the admin sees each table\'s groups and moves a whole group on the board', () => {
  beforeEach(() => {
    FakeSocket.all = [];
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('TAB-007 AC2: each card names its groups in play order, and the groups panel lists them per table with division and matches left; a shared group is on both tables', async () => {
    fakeServer(ok);
    await ready();
    expect(within(card('1')).getByText('Skupiny: Skupina A, Skupina B')).toBeInTheDocument();
    expect(within(card('2')).getByText('Skupiny: Skupina C')).toBeInTheDocument();
    expect(within(card('3')).getByText('Skupiny: Skupina A')).toBeInTheDocument();
    expect(within(card('4')).queryByText(/Skupiny:/)).toBeNull();
    expect(groupRowsText()).toEqual([
      'Skupina A · Muži 18–35 | Stôl 1 · 5 zápasov zostáva · Rozohraná · Hrá sa na viacerých stoloch',
      'Skupina B · Muži 18–35 | Stôl 1 · 6 zápasov zostáva',
      'Skupina C · Muži 18–35 | Stôl 2 · 3 zápasy zostávajú',
      'Skupina A · Muži 18–35 | Stôl 3 · 5 zápasov zostáva · Rozohraná · Hrá sa na viacerých stoloch',
    ]);
  });

  it('TAB-007 AC3: choosing another table sends the group, the table the board showed and the target with a request id, then reads the board again', async () => {
    const server = fakeServer(ok);
    await ready();
    const before = server.boardReads();
    expect(select('B', '1')).toHaveValue('t1');
    fireEvent.change(select('B', '1'), { target: { value: 't3' } });
    await waitFor(() => expect(server.changes()).toHaveLength(1));
    expect(server.changes()[0].body).toEqual({ groupId: 'gB', fromTableId: 't1', toTableId: 't3' });
    expect(server.changes()[0].requestId).toBeTruthy();
    await waitFor(() => expect(server.boardReads()).toBeGreaterThan(before));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('TAB-007 AC4: a started group cannot be moved whole, and a table out of service cannot be chosen', async () => {
    const server = fakeServer(ok);
    await ready();
    expect(select('A', '1')).toBeDisabled();
    expect(select('A', '3')).toBeDisabled();
    expect(select('A', '3')).toHaveValue('t1');
    const out = within(select('C', '2')).getByRole('option', { name: 'Stôl 4 · mimo prevádzky' });
    expect(out).toBeDisabled();
    expect(select('C', '2')).toBeEnabled();
    expect(server.changes()).toHaveLength(0);
  });

  it('TAB-007 AC4: a refusal is shown by its code (a started group, a table out of service), and the board is read again', async () => {
    let answer: Response = reply(409, { code: 'CONFLICT', reason: { code: 'group_started', groupId: 'gC' } });
    const server = fakeServer(() => answer);
    await ready();
    fireEvent.change(select('C', '2'), { target: { value: 't3' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('Skupina sa už začala hrať, celá sa presunúť nedá. Jej zápasy môžeš presúvať po jednom.');
    const reads = server.boardReads();
    answer = reply(409, { code: 'CONFLICT', reason: { code: 'table_out_of_service', tableId: 't3' } });
    fireEvent.change(select('C', '2'), { target: { value: 't3' } });
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Stôl 3 je mimo prevádzky a nedostane zápasy.'));
    await waitFor(() => expect(server.boardReads()).toBeGreaterThan(reads));
  });

  it('TAB-007 AC3: a group that moved since the board was read is refused as stale, and the text says so', async () => {
    fakeServer(() => reply(409, { code: 'STALE_VERSION', field: 'fromTableId' }));
    await ready();
    fireEvent.change(select('B', '1'), { target: { value: 't2' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('Skupina sa medzitým presunula.');
  });
});
