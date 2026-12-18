// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { AccountsScreen } from '../AccountsScreen';

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

interface Account {
  id: string;
  email: string;
  name: string;
  createdAt: string;
}

const OLDER: Account = { id: 'acc-1', email: 'maria@example.test', name: 'Mária Kováčová', createdAt: '2026-12-18T08:15:00.000Z' };
const NEWER: Account = { id: 'acc-2', email: 'jozef@example.test', name: 'Jozef Horváth', createdAt: '2026-12-18T09:40:00.000Z' };

/** A fake server: the pending list (as the server orders it) and the decisions, which remove the account. */
function fakeServer(start: Account[], opts: { list?: () => Response; decide?: () => Response } = {}) {
  let pending = [...start];
  const calls: Array<{ url: string; method: string; requestId: string | null }> = [];
  const m = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    calls.push({ url, method, requestId: new Headers(init?.headers).get('X-Request-ID') });
    if (url.endsWith('/api/admin/accounts/pending')) return opts.list ? opts.list() : reply(200, { accounts: pending });
    const match = /\/api\/admin\/accounts\/([^/]+)\/(approve|reject)$/.exec(url);
    if (match && method === 'POST') {
      if (opts.decide) return opts.decide();
      pending = pending.filter((a) => a.id !== match[1]);
      return reply(200, { id: match[1], approvalStatus: match[2] === 'approve' ? 'approved' : 'rejected' });
    }
    throw new Error(`unexpected ${method} ${url}`);
  });
  vi.stubGlobal('fetch', m);
  return calls;
}

function renderScreen() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AccountsScreen />
    </QueryClientProvider>,
  );
}

describe('ADM-010: the platform admin approves or rejects organiser accounts', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('ADM-010 AC2: lists the waiting accounts with email, name and sign-up date, oldest first', async () => {
    fakeServer([OLDER, NEWER]);
    renderScreen();
    const list = await screen.findByRole('list', { name: 'Účty čakajúce na schválenie' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Mária Kováčová');
    expect(rows[0]).toHaveTextContent('maria@example.test');
    expect(rows[0]).toHaveTextContent(/Registrácia .*2026/);
    expect(rows[1]).toHaveTextContent('Jozef Horváth');
    expect(screen.getByText('2 účty')).toBeInTheDocument();
  });

  it('ADM-010 AC2: approving asks first, then sends one approval with a request id and the account leaves the list', async () => {
    const calls = fakeServer([OLDER, NEWER]);
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: 'Schváliť účet maria@example.test' }));
    const dialog = screen.getByRole('dialog', { name: 'Schváliť účet?' });
    expect(dialog).toHaveTextContent('Mária Kováčová (maria@example.test)');
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Schváliť' }));
    expect(await screen.findByText('Účet maria@example.test je schválený.')).toBeInTheDocument();
    const posts = calls.filter((c) => c.method === 'POST');
    expect(posts).toHaveLength(1);
    expect(posts[0].url).toMatch(/\/api\/admin\/accounts\/acc-1\/approve$/);
    expect(posts[0].requestId).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Mária Kováčová')).toBeNull());
    expect(screen.getByText('Jozef Horváth')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('ADM-010 AC2: rejecting asks first and says the decision cannot be undone; Cancel sends nothing', async () => {
    const calls = fakeServer([OLDER]);
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: 'Zamietnuť účet maria@example.test' }));
    const dialog = screen.getByRole('dialog', { name: 'Zamietnuť účet?' });
    expect(dialog).toHaveTextContent('nedá vrátiť');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zrušiť' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Zamietnuť účet maria@example.test' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Zamietnuť' }));
    expect(await screen.findByText('Účet maria@example.test je zamietnutý.')).toBeInTheDocument();
    expect(calls.filter((c) => c.method === 'POST')[0].url).toMatch(/\/acc-1\/reject$/);
    expect(await screen.findByText('Žiadne účty nečakajú')).toBeInTheDocument();
  });

  it('ADM-010 AC2: an account another platform admin already decided is said, and the list is read again', async () => {
    fakeServer([OLDER], { decide: () => reply(409, { code: 'INVALID_STATE' }) });
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: 'Schváliť účet maria@example.test' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Schváliť' }));
    expect(await screen.findByText('O účte maria@example.test už bolo rozhodnuté. Zoznam je obnovený.')).toBeInTheDocument();
  });

  it('ADM-010 AC3: an organiser who opens the list is refused (403) and sees no accounts', async () => {
    fakeServer([], { list: () => reply(403, { code: 'FORBIDDEN' }) });
    renderScreen();
    expect(await screen.findByRole('alert')).toHaveTextContent('Tento zoznam je len pre správcov platformy.');
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('ADM-010 AC2: with no waiting account the empty state is shown', async () => {
    fakeServer([]);
    renderScreen();
    expect(await screen.findByText('Žiadne účty nečakajú')).toBeInTheDocument();
    expect(screen.getByText('Nové účty sa tu zobrazia po overení e-mailu.')).toBeInTheDocument();
  });
});
