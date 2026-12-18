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

/** Synthetic board (Slovak sample names, docs/05-slovak.md): table 1 plays, table 2 has a queue only, table 3 is free. */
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
        version: 3,
      },
      queue: [],
    },
    {
      id: 't2',
      label: '2',
      status: 'free',
      seq: 4,
      current: null,
      queue: [{ matchId: 'm2', position: 1, called: false, playerA: 'Ján Varga', playerB: 'Tomáš Baláž', version: 1 }],
    },
    { id: 't3', label: '3', status: 'free', seq: 1, current: null, queue: [] },
  ];
}

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

interface Call {
  method: string;
  path: string;
  body: unknown;
  requestId: string | null;
}

/** Fake server: the board route, the flags list and the admin takeover of `m1` (answered by `takeover()`). */
function fakeServer(takeover: () => Response | Promise<Response>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const url = new URL(raw, 'http://localhost');
      const method = (init?.method ?? 'GET').toUpperCase();
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
      calls.push({ method, path: url.pathname, body, requestId: new Headers(init?.headers).get('X-Request-ID') });
      if (url.pathname === '/api/admin/tables/board') return reply(200, { tables: makeBoard() });
      if (url.pathname === '/api/admin/flags') return reply(200, { flags: [] });
      if (method === 'POST' && url.pathname === '/api/admin/matches/m1/takeover') return takeover();
      return reply(404, { code: 'NOT_FOUND' });
    }),
  );
  return {
    takeovers: () => calls.filter((c) => c.method === 'POST' && c.path === '/api/admin/matches/m1/takeover'),
    boardReads: () => calls.filter((c) => c.path === '/api/admin/tables/board').length,
  };
}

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
  return { queryClient };
}

const card = (label: string) => screen.getByRole('listitem', { name: `Stôl ${label}` });
const takeButton = () => screen.queryByRole('button', { name: 'Prevziať zápas' });

async function openDialog() {
  await screen.findByRole('listitem', { name: 'Stôl 1' });
  fireEvent.click(takeButton()!);
  return screen.getByRole('dialog', { name: 'Prevziať zápas na stole 1?' });
}

describe('TAB-006 AC3: the admin takes over a match in play from the board', () => {
  beforeEach(() => {
    FakeSocket.all = [];
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('TAB-006 AC3: the takeover is offered only on the card of a match in play', async () => {
    fakeServer(() => reply(200, { takeover: { version: 4 } }));
    renderBoard();
    await screen.findByRole('listitem', { name: 'Stôl 1' });
    expect(within(card('1')).getByRole('button', { name: 'Prevziať zápas' })).toBeInTheDocument();
    expect(within(card('2')).queryByRole('button', { name: 'Prevziať zápas' })).not.toBeInTheDocument();
    expect(within(card('3')).queryByRole('button', { name: 'Prevziať zápas' })).not.toBeInTheDocument();
  });

  it('TAB-006 AC3: the question names the table, the focus starts on Zrušiť, and Zrušiť sends nothing', async () => {
    const server = fakeServer(() => reply(200, { takeover: { version: 4 } }));
    renderBoard();
    const dialog = await openDialog();
    expect(dialog).toHaveTextContent('Telefón, ktorý zápas zapisuje, sa zastaví');
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Zrušiť' })).toHaveFocus());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zrušiť' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(server.takeovers()).toHaveLength(0);
  });

  it('TAB-006 AC3: Escape closes the question without a takeover', async () => {
    const server = fakeServer(() => reply(200, { takeover: { version: 4 } }));
    renderBoard();
    await openDialog();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(server.takeovers()).toHaveLength(0);
  });

  it('TAB-006 AC3 & SCO-004 AC3: confirming sends the match version and a console id, then reads the board again', async () => {
    const server = fakeServer(() => reply(200, { takeover: { version: 4 } }));
    const { queryClient } = renderBoard();
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    const dialog = await openDialog();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Prevziať zápas' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const [sent] = server.takeovers();
    expect(sent.body).toEqual({ version: 3, deviceId: expect.stringMatching(/^console-/) });
    expect(sent.requestId).toBeTruthy();
    expect(invalidate).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ['admin', 'control-room', 'board'] }));
  });

  it('TAB-006 AC3 & PLT-001 AC3: a stale version says so and keeps the question open', async () => {
    fakeServer(() => reply(409, { code: 'STALE_VERSION', match: { id: 'm1', version: 4 } }));
    renderBoard();
    const dialog = await openDialog();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Prevziať zápas' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Zápas sa medzitým zmenil.');
    expect(screen.getByRole('dialog', { name: 'Prevziať zápas na stole 1?' })).toBeInTheDocument();
  });

  it('TAB-006 AC3 & PLT-001 AC2: a retry after no answer sends the same request id', async () => {
    let answers = 0;
    const server = fakeServer(() => {
      answers += 1;
      return answers === 1 ? reply(503, { code: 'SERVER_BUSY' }) : reply(200, { takeover: { version: 4 } });
    });
    renderBoard();
    const dialog = await openDialog();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Prevziať zápas' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Nevieme, či sa zápas prevzal.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Prevziať zápas' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const [first, second] = server.takeovers();
    expect(first.requestId).toBeTruthy();
    expect(second.requestId).toBe(first.requestId);
  });
});
