// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { formatTime } from '@/lib/format';
import { IssueFlagsPanel } from '../IssueFlagsPanel';
import type { OpenFlag } from '../flags-api';

/** Synthetic flags (Slovak sample names, docs/05-slovak.md). */
function makeFlags(): OpenFlag[] {
  return [
    {
      id: '11111111-1111-4111-8111-111111111111',
      kind: 'injury',
      refereeName: 'Rozhodca Ján',
      tableId: 't1',
      tableLabel: '1',
      matchId: 'm1',
      match: {
        stage: 'group',
        round: 1,
        status: 'in_play',
        divisionName: 'Muži 18–35',
        playerA: 'Jozef Horváth',
        playerB: 'Peter Novák',
        tableId: 't1',
        tableLabel: '1',
      },
      createdAt: '2026-12-29T09:15:00.000Z',
    },
    {
      id: '22222222-2222-4222-8222-222222222222',
      kind: 'table_problem',
      refereeName: 'Rozhodca Eva',
      tableId: 't2',
      tableLabel: '2',
      matchId: null,
      match: null,
      createdAt: '2026-12-29T09:20:00.000Z',
    },
  ];
}

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

interface Call {
  method: string;
  path: string;
  requestId: string | null;
}

/** Fake server: the flags list from `list()`, the resolve answer from `resolve(id)`. */
function fakeServer(list: () => Response, resolve: (id: string) => Response | Promise<Response> = (id) => reply(200, { id, changed: true })) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const url = new URL(raw, 'http://localhost');
      const method = (init?.method ?? 'GET').toUpperCase();
      calls.push({ method, path: url.pathname, requestId: new Headers(init?.headers).get('X-Request-ID') });
      if (method === 'GET' && url.pathname === '/api/admin/flags') return list();
      const m = /^\/api\/admin\/flags\/([^/]+)\/resolve$/.exec(url.pathname);
      if (method === 'POST' && m) return resolve(m[1]);
      return reply(404, { code: 'NOT_FOUND' });
    }),
  );
  return {
    calls,
    listCalls: () => calls.filter((c) => c.method === 'GET').length,
    resolves: () => calls.filter((c) => c.method === 'POST'),
  };
}

function renderPanel() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  render(
    <QueryClientProvider client={queryClient}>
      <IssueFlagsPanel />
    </QueryClientProvider>,
  );
  return queryClient;
}

const flagCard = (name: RegExp) => screen.getByRole('listitem', { name });

describe('TAB-006 AC2: the open issue flags with resolve', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('TAB-006 AC2: lists every open flag with its table, match, kind and time', async () => {
    fakeServer(() => reply(200, { flags: makeFlags() }));
    renderPanel();
    const list = await screen.findByRole('list', { name: 'Otvorené hlásenia rozhodcov' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByText('OTVORENÉ HLÁSENIA').previousSibling).toHaveTextContent('2');

    const injury = flagCard(/Zranenie, stôl 1/);
    expect(injury).toHaveTextContent('Zranenie');
    expect(injury).toHaveTextContent('Stôl 1');
    expect(injury).toHaveTextContent('Jozef Horváth proti Peter Novák');
    expect(injury).toHaveTextContent('Muži 18–35');
    expect(injury).toHaveTextContent(formatTime('2026-12-29T09:15:00.000Z'));
    expect(within(injury).getByText(formatTime('2026-12-29T09:15:00.000Z')).closest('time')).toHaveAttribute(
      'datetime',
      '2026-12-29T09:15:00.000Z',
    );

    // A flag whose match was removed still lists with its table and kind.
    const table = flagCard(/Problém so stolom, stôl 2/);
    expect(table).toHaveTextContent('Zápas už neexistuje');
    expect(table).toHaveTextContent('Stôl 2');
  });

  it('TAB-006 AC2: no open flag shows the empty state', async () => {
    fakeServer(() => reply(200, { flags: [] }));
    renderPanel();
    expect(await screen.findByText('Žiadne hlásenia')).toBeInTheDocument();
    expect(screen.getByText('Rozhodcovia zatiaľ nič nenahlásili.')).toBeInTheDocument();
  });

  it('TAB-006 AC2: a failed load shows an error with a retry, never an empty list', async () => {
    let fail = true;
    fakeServer(() => (fail ? reply(500, { code: 'INTERNAL_ERROR' }) : reply(200, { flags: makeFlags() })));
    renderPanel();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Hlásenia sa nepodarilo načítať');
    expect(screen.queryByText('Žiadne hlásenia')).not.toBeInTheDocument();
    fail = false;
    fireEvent.click(within(alert).getByRole('button', { name: 'Skúsiť znova' }));
    expect(await screen.findByRole('list', { name: 'Otvorené hlásenia rozhodcov' })).toBeInTheDocument();
  });

  it('TAB-006 AC2: resolving sends the request id, then reads the list again and the flag is gone', async () => {
    let flags = makeFlags();
    const server = fakeServer(
      () => reply(200, { flags }),
      (id) => {
        flags = flags.filter((f) => f.id !== id);
        return reply(200, { id, changed: true });
      },
    );
    renderPanel();
    await screen.findByRole('list', { name: 'Otvorené hlásenia rozhodcov' });
    const before = server.listCalls();
    fireEvent.click(within(flagCard(/Zranenie/)).getByRole('button', { name: 'Vyriešiť' }));

    await waitFor(() => expect(screen.queryByRole('listitem', { name: /Zranenie/ })).not.toBeInTheDocument());
    expect(server.resolves()).toHaveLength(1);
    expect(server.resolves()[0].path).toBe('/api/admin/flags/11111111-1111-4111-8111-111111111111/resolve');
    expect(server.resolves()[0].requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(server.listCalls()).toBeGreaterThan(before);
    expect(flagCard(/Problém so stolom/)).toBeInTheDocument();
  });

  it('TAB-006 AC2: a flag another admin already resolved simply leaves the list, without an error', async () => {
    let flags = makeFlags();
    fakeServer(
      () => reply(200, { flags }),
      (id) => {
        flags = flags.filter((f) => f.id !== id);
        return reply(200, { id, changed: false });
      },
    );
    renderPanel();
    await screen.findByRole('list', { name: 'Otvorené hlásenia rozhodcov' });
    fireEvent.click(within(flagCard(/Zranenie/)).getByRole('button', { name: 'Vyriešiť' }));
    await waitFor(() => expect(screen.queryByRole('listitem', { name: /Zranenie/ })).not.toBeInTheDocument());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('TAB-006 AC2: a flag that no longer exists (NOT_FOUND) leaves the list without an error', async () => {
    let flags = makeFlags();
    fakeServer(
      () => reply(200, { flags }),
      () => {
        flags = flags.slice(1);
        return reply(404, { code: 'NOT_FOUND' });
      },
    );
    renderPanel();
    await screen.findByRole('list', { name: 'Otvorené hlásenia rozhodcov' });
    fireEvent.click(within(flagCard(/Zranenie/)).getByRole('button', { name: 'Vyriešiť' }));
    await waitFor(() => expect(screen.queryByRole('listitem', { name: /Zranenie/ })).not.toBeInTheDocument());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('TAB-006 AC2: a refusal is shown in Slovak by its error code and the flag stays', async () => {
    const server = fakeServer(
      () => reply(200, { flags: makeFlags() }),
      () => reply(409, { code: 'INVALID_STATE' }),
    );
    renderPanel();
    await screen.findByRole('list', { name: 'Otvorené hlásenia rozhodcov' });
    const before = server.listCalls();
    fireEvent.click(within(flagCard(/Zranenie/)).getByRole('button', { name: 'Vyriešiť' }));
    const alert = await within(flagCard(/Zranenie/)).findByRole('alert');
    expect(alert).toHaveTextContent('Hlásenie sa nepodarilo vyriešiť. Túto akciu nie je možné vykonať v aktuálnom stave.');
    expect(alert).not.toHaveTextContent('INVALID_STATE');
    await waitFor(() => expect(server.listCalls()).toBeGreaterThan(before));
    expect(within(flagCard(/Zranenie/)).getByRole('button', { name: 'Vyriešiť' })).toBeEnabled();
  });

  it('TAB-006 AC2: a busy server (503) says the outcome is unknown, and a retry sends the same request id', async () => {
    let busy = true;
    const server = fakeServer(
      () => reply(200, { flags: makeFlags() }),
      (id) => (busy ? reply(503, { code: 'SERVER_BUSY' }) : reply(200, { id, changed: true })),
    );
    renderPanel();
    await screen.findByRole('list', { name: 'Otvorené hlásenia rozhodcov' });
    fireEvent.click(within(flagCard(/Zranenie/)).getByRole('button', { name: 'Vyriešiť' }));
    expect(await within(flagCard(/Zranenie/)).findByRole('alert')).toHaveTextContent('Nevieme, či sa hlásenie vyriešilo.');
    busy = false;
    fireEvent.click(within(flagCard(/Zranenie/)).getByRole('button', { name: 'Vyriešiť' }));
    await waitFor(() => expect(server.resolves()).toHaveLength(2));
    const [first, second] = server.resolves();
    expect(second.requestId).toBe(first.requestId);
  });
});

describe('REG-008 AC6: an issue flag names the players with their nicknames', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('REG-008 AC6: the nickname follows the real name of the player who has one', async () => {
    const [flag] = makeFlags();
    fakeServer(() => reply(200, { flags: [{ ...flag, match: { ...flag!.match, nicknameA: 'Jožko', nicknameB: null } }] }));
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <IssueFlagsPanel />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('heading', { level: 2 })).toHaveTextContent(/^Jozef Horváth · Jožko proti Peter Novák$/);
  });
});
