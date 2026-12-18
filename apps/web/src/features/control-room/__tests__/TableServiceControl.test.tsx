// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { TableServiceControl } from '../TableServiceControl';
import type { BoardTable } from '../board-api';

const table = (status: BoardTable['status']): BoardTable => ({
  id: 't2',
  label: '2',
  status,
  seq: 4,
  current: null,
  queue: [{ matchId: 'm3', position: 1, called: true, playerA: 'Ján Varga', playerB: 'Tomáš Baláž', version: 1 }],
});

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

interface Call {
  method: string;
  path: string;
  body: unknown;
  requestId: string | null;
}

/** Fake server: answers `PATCH /api/admin/tables/:id` with whatever `answer()` gives. */
function fakeServer(answer: (body: { status: string }) => Response | Promise<Response>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const url = new URL(raw, 'http://localhost');
      const method = (init?.method ?? 'GET').toUpperCase();
      const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as { status: string }) : undefined;
      calls.push({ method, path: url.pathname, body, requestId: new Headers(init?.headers).get('X-Request-ID') });
      if (method === 'PATCH' && url.pathname === '/api/admin/tables/t2' && body) return answer(body);
      return reply(404, { code: 'NOT_FOUND' });
    }),
  );
  return { patches: () => calls.filter((c) => c.method === 'PATCH') };
}

function renderControl(status: BoardTable['status']) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
  render(
    <QueryClientProvider client={queryClient}>
      <TableServiceControl table={table(status)} />
    </QueryClientProvider>,
  );
  const boardReads = () =>
    invalidate.mock.calls.filter(([filters]) => JSON.stringify(filters?.queryKey) === JSON.stringify(['admin', 'control-room', 'board'])).length;
  return { boardReads };
}

describe('TAB-001 AC2: the admin marks a table out of service and back from the board', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('TAB-001 AC2: taking a table out asks first, with the focus on Zrušiť, and Zrušiť sends nothing', async () => {
    const server = fakeServer(() => reply(200, { id: 't2', status: 'out_of_service' }));
    renderControl('free');
    fireEvent.click(screen.getByRole('button', { name: 'Mimo prevádzky' }));
    const dialog = screen.getByRole('dialog', { name: 'Vyradiť stôl 2 z prevádzky?' });
    expect(dialog).toHaveTextContent('Stôl nedostane nové zápasy.');
    expect(dialog).toHaveTextContent('Zápas, ktorý sa na stole práve hrá, sa dohrá.');
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Zrušiť' })).toHaveFocus());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zrušiť' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(server.patches()).toHaveLength(0);
  });

  it('TAB-001 AC2: Escape closes the confirmation without a change', () => {
    const server = fakeServer(() => reply(200, { id: 't2', status: 'out_of_service' }));
    renderControl('free');
    fireEvent.click(screen.getByRole('button', { name: 'Mimo prevádzky' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(server.patches()).toHaveLength(0);
  });

  it('TAB-001 AC2: confirming sends the new status with a request id and reads the board again', async () => {
    const server = fakeServer(() => reply(200, { id: 't2', status: 'out_of_service' }));
    const { boardReads } = renderControl('free');
    fireEvent.click(screen.getByRole('button', { name: 'Mimo prevádzky' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Vyradiť z prevádzky' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(server.patches()).toHaveLength(1);
    expect(server.patches()[0].body).toEqual({ status: 'out_of_service' });
    expect(server.patches()[0].requestId).toMatch(/^[0-9a-f-]{36}$/);
    await waitFor(() => expect(boardReads()).toBe(1));
  });

  it('TAB-001 AC2: a table out of service is put back at once, without a confirmation', async () => {
    const server = fakeServer(() => reply(200, { id: 't2', status: 'free' }));
    const { boardReads } = renderControl('out_of_service');
    expect(screen.queryByRole('button', { name: 'Mimo prevádzky' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Vrátiť do prevádzky' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(server.patches()).toHaveLength(1));
    expect(server.patches()[0].body).toEqual({ status: 'free' });
    await waitFor(() => expect(boardReads()).toBe(1));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('TAB-001 AC2: a refusal is shown in Slovak by its error code, the dialog stays and the board is read again', async () => {
    fakeServer(() => reply(409, { code: 'INVALID_STATE', field: 'status' }));
    const { boardReads } = renderControl('free');
    fireEvent.click(screen.getByRole('button', { name: 'Mimo prevádzky' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Vyradiť z prevádzky' }));
    const alert = await within(screen.getByRole('dialog')).findByRole('alert');
    expect(alert).toHaveTextContent('Stav stola sa nepodarilo zmeniť. Túto akciu nie je možné vykonať v aktuálnom stave.');
    expect(alert).not.toHaveTextContent('INVALID_STATE');
    await waitFor(() => expect(boardReads()).toBe(1));
  });

  it('TAB-001 AC2: a table that was removed meanwhile (NOT_FOUND) says so in Slovak', async () => {
    fakeServer(() => reply(404, { code: 'NOT_FOUND' }));
    renderControl('out_of_service');
    fireEvent.click(screen.getByRole('button', { name: 'Vrátiť do prevádzky' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Stav stola sa nepodarilo zmeniť. Požadovaný záznam sa nenašiel.');
  });

  it('TAB-001 AC2: no answer says the outcome is unknown, and a retry sends the same request id', async () => {
    let lost = true;
    const server = fakeServer(() => {
      if (lost) throw new TypeError('network down');
      return reply(200, { id: 't2', status: 'free' });
    });
    renderControl('out_of_service');
    fireEvent.click(screen.getByRole('button', { name: 'Vrátiť do prevádzky' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Nevieme, či sa stav stola zmenil.');
    lost = false;
    fireEvent.click(screen.getByRole('button', { name: 'Vrátiť do prevádzky' }));
    await waitFor(() => expect(server.patches()).toHaveLength(2));
    const [first, second] = server.patches();
    expect(second.requestId).toBe(first.requestId);
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });
});
