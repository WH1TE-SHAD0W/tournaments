// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { AdminGuard } from '../AdminGuard';
import { getSessionState } from '../auth-api';

const mockNavigate = vi.fn();
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mockNavigate,
  useLocation: () => ({ href: '/admin/setup' }),
  Link: ({ children, to, className }: { children: React.ReactNode; to: string; className?: string }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
}));

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const session = (approvalStatus: string, role = 'organiser') => ({ session: { id: 's' }, user: { id: 'u', role, approvalStatus } });

function renderGuard() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AdminGuard>
        <p>Obsah správy</p>
      </AdminGuard>
    </QueryClientProvider>,
  );
}

describe('ADM-009: a pending or rejected organiser account in the console', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('ADM-009 AC2: the session state names a pending and a rejected account; an approved one and a platform admin are signed in', async () => {
    for (const [body, state] of [
      [session('pending'), 'pending'],
      [session('rejected'), 'rejected'],
      [session('approved'), 'signed-in'],
      [session('approved', 'platform_admin'), 'signed-in'],
      [{ session: { id: 's' }, user: { id: 'u' } }, 'signed-in'],
    ] as const) {
      vi.stubGlobal('fetch', vi.fn(async () => reply(200, body)));
      expect(await getSessionState()).toBe(state);
    }
  });

  it('ADM-009 AC2: a pending account that signs in is told it waits for approval and sees nothing of the console', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(200, session('pending'))));
    renderGuard();
    expect(await screen.findByRole('heading', { level: 1, name: 'Účet čaká na schválenie' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Váš účet čaká na schválenie správcom platformy. Turnaj zatiaľ nemôžete vytvoriť.');
    expect(screen.queryByText('Obsah správy')).toBeNull();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('ADM-009 AC2, ADM-010 AC2: once a platform admin approves, the next check opens the console', async () => {
    let status = 'pending';
    vi.stubGlobal('fetch', vi.fn(async () => reply(200, session(status))));
    renderGuard();
    const check = await screen.findByRole('button', { name: 'Skontrolovať znova' });
    status = 'approved';
    fireEvent.click(check);
    expect(await screen.findByText('Obsah správy')).toBeInTheDocument();
  });

  it('ADM-009 AC7: a rejected account sees "account not approved" and no console', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(200, session('rejected'))));
    renderGuard();
    expect(await screen.findByRole('heading', { level: 1, name: 'Účet nebol schválený' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Váš účet nebol schválený. Turnaj nemôžete vytvoriť.');
    expect(screen.queryByRole('button', { name: 'Skontrolovať znova' })).toBeNull();
    expect(screen.queryByText('Obsah správy')).toBeNull();
  });

  it('ADM-009 AC2: the account can sign out from the waiting screen', async () => {
    const fetchMock = vi.fn(async (url: string) => (url === '/api/auth/sign-out' ? reply(200, { success: true }) : reply(200, session('pending'))));
    vi.stubGlobal('fetch', fetchMock);
    renderGuard();
    fireEvent.click(await screen.findByRole('button', { name: 'Odhlásiť sa' }));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/admin/sign-in', replace: true }));
    expect(fetchMock.mock.calls.some(([url]) => url === '/api/auth/sign-out')).toBe(true);
  });
});
