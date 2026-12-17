// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { queryClient as appClient } from '@/queryClient';
import { adminKey } from '../admin-api';
import { AdminGuard } from '../AdminGuard';
import { AdminSignIn } from '../AdminSignIn';
import { AdminConsole } from '../console/AdminConsole';
import { reportUnauthorized, SESSION_KEY } from '../session';
import { signInWithEmail } from '../auth-api';

const mockNavigate = vi.fn();
const mockPush = vi.fn();
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mockNavigate,
  useRouter: () => ({ history: { push: mockPush } }),
  useLocation: () => ({ pathname: '/admin/audit', href: '/admin/audit' }),
  Outlet: () => null,
  Link: ({ children, to, className }: { children: React.ReactNode; to: string; className?: string }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
}));

const reply = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });
const SESSION = { session: { id: 's' }, user: { id: 'u', name: 'Admin Jedna' } };

/** What the previous admin's screens left in the cache. */
function seed(client: QueryClient) {
  client.setQueryData(adminKey('players'), [{ name: 'Mária Kováčová' }]);
  client.setQueryData(adminKey('tournament'), { name: 'Rally' });
}
const seeded = (client: QueryClient) => client.getQueryData(adminKey('players')) !== undefined || client.getQueryData(adminKey('tournament')) !== undefined;

describe('ADM-001 AC2: no admin data outlives a session', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    appClient.clear();
    window.history.replaceState(null, '', '/admin/players');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('ADM-001 AC2: the console\'s sign-out button clears everything under adminKey()', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (url === '/api/auth/sign-out' ? reply(200, { success: true }) : reply(200, SESSION))));
    const client = new QueryClient();
    seed(client);
    render(
      <QueryClientProvider client={client}>
        <AdminConsole />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Odhlásiť sa' }));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
    // (The console's own header queries are mounted here and may refill; the screens' answers must be gone.)
    await waitFor(() => expect(client.getQueryData(adminKey('players'))).toBeUndefined());
  });

  it('ADM-001 AC2: "Odhlásiť sa" on the already-signed-in card clears it, and the card says whose session it is', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (url === '/api/auth/sign-out' ? reply(200, { success: true }) : reply(200, SESSION))));
    seed(appClient);
    render(<AdminSignIn />);
    expect(await screen.findByText('Prihlásený ako Admin Jedna.')).toBeInTheDocument();
    expect(seeded(appClient)).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Odhlásiť sa' }));
    expect(await screen.findByLabelText('E-MAIL')).toBeInTheDocument();
    expect(seeded(appClient)).toBe(false);
  });

  it('ADM-001 AC2: a successful sign-in clears what an earlier admin left behind', async () => {
    let signedIn = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/auth/sign-in/email') {
          signedIn = true;
          return reply(200, { user: { id: 'u' } });
        }
        return reply(200, signedIn ? SESSION : null);
      }),
    );
    seed(appClient);
    render(<AdminSignIn />);
    fireEvent.change(await screen.findByLabelText('E-MAIL'), { target: { value: 'sprava@example.test' } });
    fireEvent.change(screen.getByLabelText('HESLO'), { target: { value: 'test-password-not-real' } });
    fireEvent.click(screen.getByRole('button', { name: /Prihlásiť sa/ }));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/admin' }));
    expect(seeded(appClient)).toBe(false);
  });

  it('ADM-001 AC2: an ended session (a 401 that get-session confirms) clears it before the visitor reaches sign-in', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(200, SESSION)));
    const client = new QueryClient();
    render(
      <QueryClientProvider client={client}>
        <AdminGuard>
          <p>Obsah správy</p>
        </AdminGuard>
      </QueryClientProvider>,
    );
    expect(await screen.findByText('Obsah správy')).toBeInTheDocument();
    seed(client);
    act(() => reportUnauthorized(client));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
    expect(seeded(client)).toBe(false);
  });

  it('ADM-001 AC2: an expired session found by the next check clears it too', async () => {
    const answers = [reply(200, SESSION), reply(200, null)];
    vi.stubGlobal('fetch', vi.fn(async () => answers.shift() ?? reply(200, null)));
    const client = new QueryClient();
    render(
      <QueryClientProvider client={client}>
        <AdminGuard>
          <p>Obsah správy</p>
        </AdminGuard>
      </QueryClientProvider>,
    );
    expect(await screen.findByText('Obsah správy')).toBeInTheDocument();
    seed(client);
    await act(async () => {
      await client.refetchQueries({ queryKey: SESSION_KEY });
    });
    await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
    expect(seeded(client)).toBe(false);
  });

  it('ADM-001 AC2: the guard sends the visitor to sign-in once per signed-out episode, whatever happens to the address', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(200, null)));
    const client = new QueryClient();
    const view = render(
      <QueryClientProvider client={client}>
        <AdminGuard>
          <p>x</p>
        </AdminGuard>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledTimes(1));
    window.history.replaceState(null, '', '/admin/groups');
    view.rerender(
      <QueryClientProvider client={client}>
        <AdminGuard>
          <p>x</p>
        </AdminGuard>
      </QueryClientProvider>,
    );
    await new Promise((r) => setTimeout(r, 30));
    expect(mockNavigate).toHaveBeenCalledTimes(1);
    expect(mockNavigate.mock.calls[0][0].search.next).toBe('/admin/players');
  });

  it('ADM-001 AC1: the session check after a successful sign-in is tried twice before the sign-in counts as failed', async () => {
    let checks = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/auth/sign-in/email') return reply(200, { user: { id: 'u' } });
        checks += 1;
        return checks === 1 ? reply(502, 'bad gateway') : reply(200, SESSION);
      }),
    );
    expect(await signInWithEmail('sprava@example.test', 'test-password-not-real')).toEqual({ kind: 'ok' });
    expect(checks).toBe(2);
  });

  it('ADM-001 AC1: that check waits longer than the 4 seconds of a plain check', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) => {
          if (url === '/api/auth/sign-in/email') return reply(200, { user: { id: 'u' } });
          await new Promise((r) => setTimeout(r, 5000));
          return reply(200, SESSION);
        }),
      );
      const pending = signInWithEmail('sprava@example.test', 'test-password-not-real');
      await vi.advanceTimersByTimeAsync(5100);
      expect(await pending).toEqual({ kind: 'ok' });
    } finally {
      vi.useRealTimers();
    }
  });
});
