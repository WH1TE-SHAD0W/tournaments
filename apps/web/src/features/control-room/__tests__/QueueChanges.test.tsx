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
  return [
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
}

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

interface Change {
  body: Record<string, unknown>;
  requestId: string | null;
}

/** Fake server: the board, the flags, and `POST /api/admin/tables/queue-changes` answered by `answer()`. */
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
      if (method === 'POST' && url.pathname === '/api/admin/tables/queue-changes') {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        changes.push({ body, requestId: new Headers(init?.headers).get('X-Request-ID') });
        return answer(body);
      }
      return reply(404, { code: 'NOT_FOUND' });
    }),
  );
  return { changes: () => changes, boardReads: () => boardReads };
}

const ok = () => reply(200, { changed: true, affectedTableIds: ['t2', 't3'], matches: [] });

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

const queueList = () => screen.getByRole('list', { name: 'Rad zápasov všetkých stolov' });
const queueRow = (players: string) =>
  within(queueList()).getAllByRole('listitem').find((row) => row.textContent?.includes(players)) as HTMLElement;
const card = (label: string) => screen.getByRole('listitem', { name: `Stôl ${label}` });

/** A drag payload jsdom lacks: the data the row sets is what the drop reads. */
function dataTransfer() {
  const data = new Map<string, string>();
  return { setData: (k: string, v: string) => data.set(k, v), getData: (k: string) => data.get(k) ?? '', effectAllowed: 'all', dropEffect: 'move' };
}

async function ready() {
  renderBoard();
  await screen.findByRole('list', { name: 'Rad zápasov všetkých stolov' });
}

describe('TAB-004: the admin moves, reorders and swaps queued matches on the board', () => {
  beforeEach(() => {
    FakeSocket.all = [];
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("TAB-004 AC1: moving a match to another table's queue sends a move with the board's version and a request id, then reads the board again (TAB-004 AC3)", async () => {
    const server = fakeServer(ok);
    await ready();
    const before = server.boardReads();
    fireEvent.change(within(queueRow('Ján Varga')).getByRole('combobox', { name: 'Priradiť zápas Ján Varga proti Tomáš Baláž k stolu' }), {
      target: { value: 't3' },
    });
    await waitFor(() => expect(server.changes()).toHaveLength(1));
    expect(server.changes()[0]!.body).toEqual({ kind: 'move', matchId: 'm3', version: 3, toTableId: 't3', toIndex: 0 });
    expect(server.changes()[0]!.requestId).toMatch(/\S+/);
    await waitFor(() => expect(server.boardReads()).toBeGreaterThan(before));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('TAB-004 AC1: a move goes to the end of the target queue; an out-of-service table is not offered', async () => {
    const server = fakeServer(ok);
    await ready();
    const select = within(queueRow('Mária Kováčová')).getByRole('combobox');
    expect(within(select).getByRole('option', { name: 'Stôl 4 · mimo prevádzky' })).toBeDisabled();
    expect(within(select).getByRole('option', { name: 'Stôl 2' })).toBeEnabled();
    fireEvent.change(select, { target: { value: 't2' } });
    await waitFor(() => expect(server.changes()).toHaveLength(1));
    expect(server.changes()[0]!.body).toEqual({ kind: 'move', matchId: 'm2', version: 5, toTableId: 't2', toIndex: 2 });
  });

  it("TAB-004 AC1: the up and down buttons reorder a table's queue with the match's version; the ends are disabled", async () => {
    const server = fakeServer(ok);
    await ready();
    const first = queueRow('Ján Varga');
    const second = queueRow('Eva Tóthová');
    expect(within(first).getByRole('button', { name: 'Posunúť vyššie: Ján Varga proti Tomáš Baláž' })).toBeDisabled();
    expect(within(second).getByRole('button', { name: 'Posunúť nižšie: Eva Tóthová proti Zuzana Kollárová' })).toBeDisabled();
    fireEvent.click(within(second).getByRole('button', { name: 'Posunúť vyššie: Eva Tóthová proti Zuzana Kollárová' }));
    await waitFor(() => expect(server.changes()).toHaveLength(1));
    expect(server.changes()[0]!.body).toEqual({ kind: 'reorder', matchId: 'm4', version: 8, toIndex: 0 });
  });

  it('TAB-004 AC1: the swap bar swaps two matches with both versions', async () => {
    const server = fakeServer(ok);
    await ready();
    const submit = screen.getByRole('button', { name: 'Vymeniť zápasy' });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByRole('combobox', { name: 'Prvý zápas na výmenu' }), { target: { value: 'm2' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Druhý zápas na výmenu' }), { target: { value: 'm4' } });
    fireEvent.click(submit);
    await waitFor(() => expect(server.changes()).toHaveLength(1));
    expect(server.changes()[0]!.body).toEqual({ kind: 'swap', matchId: 'm2', version: 5, otherMatchId: 'm4', otherVersion: 8 });
  });

  it('TAB-004 AC1: dragging a row onto a table card moves it there, onto another row puts it in that place; an out-of-service card takes no drop', async () => {
    const server = fakeServer(ok);
    await ready();
    const drag = dataTransfer();
    fireEvent.dragStart(queueRow('Mária Kováčová'), { dataTransfer: drag });
    expect(card('3')).toHaveClass('admin-drop-ready');
    expect(card('4')).not.toHaveClass('admin-drop-ready');
    fireEvent.drop(card('4'), { dataTransfer: drag });
    expect(server.changes()).toHaveLength(0);

    fireEvent.dragStart(queueRow('Mária Kováčová'), { dataTransfer: drag });
    fireEvent.drop(card('3'), { dataTransfer: drag });
    await waitFor(() => expect(server.changes()).toHaveLength(1));
    expect(server.changes()[0]!.body).toEqual({ kind: 'move', matchId: 'm2', version: 5, toTableId: 't3', toIndex: 0 });

    await waitFor(() => expect(within(queueRow('Eva Tóthová')).getByRole('combobox')).toBeEnabled());
    const second = dataTransfer();
    fireEvent.dragStart(queueRow('Eva Tóthová'), { dataTransfer: second });
    fireEvent.drop(queueRow('Ján Varga'), { dataTransfer: second });
    await waitFor(() => expect(server.changes()).toHaveLength(2));
    expect(server.changes()[1]!.body).toEqual({ kind: 'reorder', matchId: 'm4', version: 8, toIndex: 0 });
  });

  it('TAB-004 AC2: a change that would put a player in two matches at once is refused with the reason and the match in the way', async () => {
    const server = fakeServer(() =>
      reply(409, { code: 'CONFLICT', reason: { code: 'player_clash', playerId: 'p-1', matchId: 'm3', clashingMatchId: 'm1' } }),
    );
    await ready();
    const before = server.boardReads();
    fireEvent.change(within(queueRow('Ján Varga')).getByRole('combobox'), { target: { value: 't3' } });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Zmena sa nedá urobiť: hráč by hral dva zápasy naraz. Prekáža zápas Jozef Horváth proti Peter Novák (stôl 1).',
    );
    expect(screen.getByRole('alert')).not.toHaveTextContent('p-1');
    await waitFor(() => expect(server.boardReads()).toBeGreaterThan(before));
  });

  it('TAB-004 AC2: a match in play and an out-of-service table are refused in Slovak by their code', async () => {
    let reason: Record<string, string> = { code: 'match_in_play', matchId: 'm3' };
    fakeServer(() => reply(409, { code: 'CONFLICT', reason }));
    await ready();
    fireEvent.change(within(queueRow('Ján Varga')).getByRole('combobox'), { target: { value: 't3' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('Zápas sa už hrá, nedá sa presunúť.');

    reason = { code: 'table_out_of_service', tableId: 't4' };
    await waitFor(() => expect(within(queueRow('Ján Varga')).getByRole('combobox')).toBeEnabled());
    fireEvent.change(within(queueRow('Ján Varga')).getByRole('combobox'), { target: { value: 't1' } });
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Stôl 4 je mimo prevádzky a nedostane zápasy.'));
  });

  it('TAB-004 AC1: a stale version is refused, the board is read again and the admin is told to try again', async () => {
    const server = fakeServer(() => reply(409, { code: 'STALE_VERSION' }));
    await ready();
    const before = server.boardReads();
    fireEvent.click(within(queueRow('Eva Tóthová')).getByRole('button', { name: /Posunúť vyššie/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Rad sa medzitým zmenil. Tabuľa sa načítala znova; skontroluj ju a skús to znova.');
    await waitFor(() => expect(server.boardReads()).toBeGreaterThan(before));
  });

  it('TAB-004 AC1: any other refusal is shown by its code from errors.json, never the server text', async () => {
    fakeServer(() => reply(404, { code: 'NOT_FOUND', message: 'match m3 not found' }));
    await ready();
    fireEvent.change(within(queueRow('Ján Varga')).getByRole('combobox'), { target: { value: 't3' } });
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Rad sa nepodarilo zmeniť. Požadovaný záznam sa nenašiel.');
    expect(alert).not.toHaveTextContent('not found');
  });

  it('TAB-004 AC1: with no answer the admin is told so, and trying the same change again sends the same request id', async () => {
    let attempt = 0;
    const server = fakeServer(() => (attempt++ === 0 ? reply(503, { code: 'SERVICE_UNAVAILABLE' }) : ok()));
    await ready();
    const row = () => queueRow('Eva Tóthová');
    fireEvent.click(within(row()).getByRole('button', { name: /Posunúť vyššie/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Nevieme, či sa rad zmenil.');
    await waitFor(() => expect(within(row()).getByRole('button', { name: /Posunúť vyššie/ })).toBeEnabled());
    fireEvent.click(within(row()).getByRole('button', { name: /Posunúť vyššie/ }));
    await waitFor(() => expect(server.changes()).toHaveLength(2));
    expect(server.changes()[1]!.requestId).toBe(server.changes()[0]!.requestId);
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });

  it('TAB-004 AC1: the admin\'s own change is sent at once, never held like tap-to-confirm refills (TAB-003 item 4)', async () => {
    const server = fakeServer(ok);
    await ready();
    fireEvent.click(within(queueRow('Eva Tóthová')).getByRole('button', { name: /Posunúť vyššie/ }));
    await waitFor(() => expect(server.changes()).toHaveLength(1));
    const calls = (fetch as unknown as { mock: { calls: [string | URL | Request][] } }).mock.calls.map(([input]) =>
      new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url, 'http://localhost').pathname,
    );
    expect(calls).not.toContain('/api/admin/tables/pending-moves/confirm');
  });
});
