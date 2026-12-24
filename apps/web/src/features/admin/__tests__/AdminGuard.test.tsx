// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { AdminGuard } from '../AdminGuard';
import { AdminSignIn } from '../AdminSignIn';
import { reportUnauthorized, SESSION_KEY } from '../session';

const mockNavigate = vi.fn();
const mockPush = vi.fn();
let mockLocation = { href: '/admin/players?division=kids' };
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mockNavigate,
  useRouter: () => ({ history: { push: mockPush } }),
  useLocation: () => mockLocation,
  Link: ({ children, to, className }: { children: React.ReactNode; to: string; className?: string }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
}));

const reply = (status: number, body: unknown) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const SESSION = { session: { id: 's' }, user: { id: 'u' } };

function renderGuard(client = new QueryClient()) {
  render(
    <QueryClientProvider client={client}>
      <AdminGuard>
        <p>Obsah správy</p>
      </AdminGuard>
    </QueryClientProvider>,
  );
  return client;
}

describe('ADM-001 AC2: admin route session guard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.history.replaceState(null, '', '/admin/players?division=kids');
    mockLocation = { href: '/admin/players?division=kids' };
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('ADM-001 AC2: shows no admin content until the session is confirmed', async () => {
    let answer: (r: Response) => void = () => {};
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((r) => (answer = r))));
    renderGuard();
    expect(screen.getByText('Overuje sa prihlásenie...')).toBeInTheDocument();
    expect(screen.queryByText('Obsah správy')).toBeNull();
    answer(reply(200, SESSION));
    expect(await screen.findByText('Obsah správy')).toBeInTheDocument();
  });

  it('ADM-001 AC2: a signed-out visitor goes to sign-in with the page asked for, and sees no content', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(200, null)));
    renderGuard();
    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith({
        to: '/admin/sign-in',
        search: { next: '/admin/players?division=kids', ended: undefined },
        replace: true,
      }),
    );
    expect(screen.queryByText('Obsah správy')).toBeNull();
  });

  it('ADM-001 AC2: a 401 from get-session also means signed out', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(401, { code: 'UNAUTHORIZED' })));
    renderGuard();
    await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
  });

  it('ADM-001 AC2: an unreachable server shows its own state, not the sign-in form, and can be retried', async () => {
    const answers = [() => reply(502, '<html>bad gateway</html>'), () => reply(200, SESSION)];
    const m = vi.fn(async () => (answers.shift() ?? answers[0] ?? (() => reply(200, SESSION)))());
    vi.stubGlobal('fetch', m);
    renderGuard();
    expect(await screen.findByText('Server neodpovedá')).toBeInTheDocument();
    expect(screen.queryByLabelText('E-MAIL')).toBeNull();
    expect(mockNavigate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Skúsiť znova' }));
    expect(await screen.findByText('Obsah správy')).toBeInTheDocument();
  });

  it('ADM-001 AC2: no answer and a non-JSON answer are unreachable too', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new TypeError('fetch failed');
    }));
    renderGuard();
    expect(await screen.findByText('Server neodpovedá')).toBeInTheDocument();
    cleanup();
    vi.stubGlobal('fetch', vi.fn(async () => reply(200, '<html>proxy</html>')));
    renderGuard();
    expect(await screen.findByText('Server neodpovedá')).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('ADM-001 AC2: a hanging check ends in the unreachable state', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_u: string, init?: RequestInit) =>
          new Promise<Response>((_r, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('t', 'TimeoutError')))),
      ),
    );
    renderGuard();
    await vi.advanceTimersByTimeAsync(10100);
    expect(await screen.findByText('Server neodpovedá')).toBeInTheDocument();
  });

  it('ADM-011 AC9: a session that ends while a screen is open sends the visitor to sign-in with a message and no page to return to', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(200, SESSION)));
    const client = renderGuard();
    expect(await screen.findByText('Obsah správy')).toBeInTheDocument();
    act(() => reportUnauthorized(client));
    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith({
        to: '/admin/sign-in',
        search: { next: undefined, ended: true },
        replace: true,
      }),
    );
  });

  it('ADM-001 AC2: a later check that finds no session also ends the open screen (focus or interval)', async () => {
    const answers = [reply(200, SESSION), reply(200, null)];
    vi.stubGlobal('fetch', vi.fn(async () => answers.shift() ?? reply(200, null)));
    const client = renderGuard();
    expect(await screen.findByText('Obsah správy')).toBeInTheDocument();
    await act(async () => {
      await client.refetchQueries({ queryKey: ['admin', 'session'] });
    });
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith(expect.objectContaining({ search: expect.objectContaining({ ended: true }) })));
  });

  it.each(['/admin', '/admin/t/t1/setup'])(
    'ADM-011 AC9: a session that ends on %s reads no tournament list and names no page, so sign-in opens the list',
    async (path) => {
      window.history.replaceState(null, '', path);
      mockLocation = { href: path };
      const fetched: string[] = [];
      let signedIn = true;
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) => {
          fetched.push(url);
          return reply(200, signedIn ? SESSION : null);
        }),
      );
      const client = renderGuard();
      expect(await screen.findByText('Obsah správy')).toBeInTheDocument();
      signedIn = false;
      act(() => reportUnauthorized(client));
      await waitFor(() =>
        expect(mockNavigate).toHaveBeenCalledWith({ to: '/admin/sign-in', search: { next: undefined, ended: true }, replace: true }),
      );
      expect(fetched.filter((url) => url !== '/api/auth/get-session')).toEqual([]);
    },
  );

  it('ADM-001 AC2: after sign-in the visitor returns to the page asked for, never to another site', async () => {
    const state = { signedIn: false };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/auth/sign-in/email') {
          state.signedIn = true;
          return reply(200, {});
        }
        return reply(200, state.signedIn ? SESSION : null);
      }),
    );
    render(<AdminSignIn next="/admin/players?division=kids" />);
    fireEvent.change(await screen.findByLabelText('E-MAIL'), { target: { value: 'sprava@example.test' } });
    fireEvent.change(screen.getByLabelText('HESLO'), { target: { value: 'test-password-not-real' } });
    fireEvent.click(screen.getByRole('button', { name: /Prihlásiť sa/ }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/admin/players?division=kids'));
    cleanup();
    mockPush.mockClear();
    mockNavigate.mockClear();
    state.signedIn = false;
    render(<AdminSignIn next="https://evil.example/admin" />);
    fireEvent.change(await screen.findByLabelText('E-MAIL'), { target: { value: 'sprava@example.test' } });
    fireEvent.change(screen.getByLabelText('HESLO'), { target: { value: 'test-password-not-real' } });
    fireEvent.click(screen.getByRole('button', { name: /Prihlásiť sa/ }));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/admin' }));
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('ADM-001 AC2: the sign-in screen says when the session ended', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(200, null)));
    render(<AdminSignIn sessionEnded />);
    expect(await screen.findByText('Vaše prihlásenie vypršalo. Prihláste sa znova.')).toBeInTheDocument();
  });

  it('ADM-001 AC2: a late 401 report with no guard mounted leaves no signed-out entry behind', () => {
    const client = new QueryClient();
    reportUnauthorized(client);
    expect(client.getQueryData(SESSION_KEY)).toBeUndefined();
    expect(client.getQueryCache().find({ queryKey: SESSION_KEY })).toBeUndefined();
  });

  it('ADM-001 AC2: signing in clears a leftover guard answer', async () => {
    const { queryClient } = await import('@/queryClient');
    queryClient.setQueryData(SESSION_KEY, 'signed-out');
    const state = { signedIn: false };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/auth/sign-in/email') {
          state.signedIn = true;
          return reply(200, {});
        }
        return reply(200, state.signedIn ? SESSION : null);
      }),
    );
    render(<AdminSignIn />);
    fireEvent.change(await screen.findByLabelText('E-MAIL'), { target: { value: 'sprava@example.test' } });
    fireEvent.change(screen.getByLabelText('HESLO'), { target: { value: 'test-password-not-real' } });
    fireEvent.click(screen.getByRole('button', { name: /Prihlásiť sa/ }));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
    expect(queryClient.getQueryData(SESSION_KEY)).toBeUndefined();
  });

  it('ADM-001 AC2: the unreachable card keeps its button, and the focus, while it retries', async () => {
    let calls = 0;
    let release: (r: Response) => void = () => {};
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        calls += 1;
        return calls === 1 ? Promise.resolve(reply(502, '<html></html>')) : new Promise<Response>((r) => (release = r));
      }),
    );
    renderGuard();
    const button = await screen.findByRole('button', { name: 'Skúsiť znova' });
    button.focus();
    fireEvent.click(button);
    const retrying = await screen.findByRole('button', { name: 'Skúša sa...' });
    expect(retrying).toBe(button);
    expect(retrying).toHaveFocus();
    expect(retrying).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('heading', { level: 1, name: 'Server neodpovedá' })).toBeInTheDocument();
    release(reply(200, SESSION));
    expect(await screen.findByText('Obsah správy')).toBeInTheDocument();
  });

  it('ADM-001 AC2: a server that sends headers and then stalls on the body still ends in unreachable', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.stubGlobal(
      'fetch',
      vi.fn((_u: string, init?: RequestInit) =>
        Promise.resolve({
          status: 200,
          ok: true,
          statusText: 'OK',
          headers: new Headers(),
          text: () => new Promise<string>((_r, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('t', 'TimeoutError')))),
        } as unknown as Response),
      ),
    );
    renderGuard();
    await vi.advanceTimersByTimeAsync(10100);
    expect(await screen.findByRole('heading', { level: 1, name: 'Server neodpovedá' })).toBeInTheDocument();
  });
});
