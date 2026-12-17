// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { ForgotPassword } from '../ForgotPassword';
import { ResetPassword } from '../ResetPassword';
import { AdminSignIn } from '../AdminSignIn';

const mockNavigate = vi.fn();
const mockPush = vi.fn();
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mockNavigate,
  useRouter: () => ({ history: { push: mockPush } }),
  Link: ({ children, to, className }: { children: React.ReactNode; to: string; className?: string }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
}));

const EMAIL = 'sprava@example.test';
const NEW_PASSWORD = 'new-test-password-not-real';
const TOKEN = 'test-token-not-real';

function reply(status: number, body: unknown = {}, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers });
}

function fakeFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const m = vi.fn(async (url: string, init?: RequestInit) => handler(url, init));
  vi.stubGlobal('fetch', m);
  return m;
}

describe('ADM-001 AC1: password reset screens', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', `/admin/reset-password?token=${TOKEN}`);
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  async function askFor(email: string) {
    fireEvent.change(screen.getByLabelText('E-MAIL'), { target: { value: email } });
    fireEvent.click(screen.getByRole('button', { name: /Poslať odkaz/ }));
  }

  it('ADM-001 AC1: asking for a link sends the email and the landing path, and shows a text that promises no email', async () => {
    const m = fakeFetch(() => reply(200, { status: true, message: 'If this email exists in our system, check your email for the reset link' }));
    render(<ForgotPassword />);
    await askFor(EMAIL);
    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent('Ak e-mail patrí k účtu');
    const [url, init] = m.mock.calls[0];
    expect(url).toBe('/api/auth/request-password-reset');
    expect(JSON.parse(init!.body as string)).toEqual({ email: EMAIL, redirectTo: '/admin/reset-password' });
  });

  it('ADM-001 AC1: too many requests shows the waiting time; no connection has its own message', async () => {
    fakeFetch(() => reply(429, {}, { 'X-Retry-After': '45' }));
    render(<ForgotPassword />);
    await askFor(EMAIL);
    expect(await screen.findByText('Príliš veľa pokusov. Skúste to znova o 45 sekúnd.')).toBeInTheDocument();
    cleanup();
    fakeFetch(() => {
      throw new TypeError('fetch failed');
    });
    render(<ForgotPassword />);
    await askFor(EMAIL);
    expect(await screen.findByText(/Nie je spojenie so serverom/)).toBeInTheDocument();
  });

  async function setPasswords(a: string, b: string) {
    fireEvent.change(await screen.findByLabelText('NOVÉ HESLO'), { target: { value: a } });
    fireEvent.change(screen.getByLabelText('NOVÉ HESLO ZNOVA'), { target: { value: b } });
    fireEvent.click(screen.getByRole('button', { name: /Nastaviť heslo/ }));
  }

  it('ADM-001 AC1: the link token is taken out of the address and sent in the body, then sign-in gets a message', async () => {
    const m = fakeFetch(() => reply(200, { status: true }));
    render(<ResetPassword />);
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/admin/reset-password', search: {}, replace: true }));
    await setPasswords(NEW_PASSWORD, NEW_PASSWORD);
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/admin/sign-in', search: { reset: true } }));
    const [url, init] = m.mock.calls[0];
    expect(url).toBe('/api/auth/reset-password');
    expect(String(url)).not.toContain(TOKEN);
    expect(JSON.parse(init!.body as string)).toEqual({ newPassword: NEW_PASSWORD, token: TOKEN });
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(TOKEN);
  });

  it('ADM-001 AC1: the token survives the address being cleaned (kept in memory)', async () => {
    const m = fakeFetch(() => reply(200, { status: true }));
    const { rerender } = render(<ResetPassword />);
    window.history.replaceState(null, '', '/admin/reset-password');
    rerender(<ResetPassword />);
    await setPasswords(NEW_PASSWORD, NEW_PASSWORD);
    await waitFor(() => expect(m).toHaveBeenCalled());
    expect(JSON.parse(m.mock.calls[0][1]!.body as string).token).toBe(TOKEN);
  });

  it('ADM-001 AC1: two different passwords or a short one are refused without a request', async () => {
    const m = fakeFetch(() => reply(200));
    render(<ResetPassword />);
    await setPasswords(NEW_PASSWORD, 'something-else-not-real');
    expect(await screen.findByText('Heslá sa nezhodujú.')).toHaveAttribute('role', 'alert');
    await setPasswords('short', 'short');
    expect(await screen.findByText('Heslo musí mať aspoň 12 znakov.')).toBeInTheDocument();
    expect(m).not.toHaveBeenCalled();
  });

  it('ADM-001 AC1: both password fields use new-password', async () => {
    render(<ResetPassword />);
    expect(await screen.findByLabelText('NOVÉ HESLO')).toHaveAttribute('autocomplete', 'new-password');
    expect(screen.getByLabelText('NOVÉ HESLO ZNOVA')).toHaveAttribute('autocomplete', 'new-password');
  });

  it('ADM-001 AC1: a missing token, an error in the link and a refused token each show the bad-link state with a way to ask again', async () => {
    window.history.replaceState(null, '', '/admin/reset-password');
    const { unmount } = render(<ResetPassword />);
    expect(screen.getByText('Odkaz nie je platný')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Poslať nový odkaz/ })).toHaveAttribute('href', '/admin/forgot-password');
    unmount();
    window.history.replaceState(null, '', '/admin/reset-password?error=INVALID_TOKEN');
    const second = render(<ResetPassword />);
    expect(screen.getByText('Odkaz nie je platný')).toBeInTheDocument();
    second.unmount();
    window.history.replaceState(null, '', `/admin/reset-password?token=${TOKEN}`);
    fakeFetch(() => reply(400, { code: 'INVALID_TOKEN', message: 'Invalid token' }));
    render(<ResetPassword />);
    await setPasswords(NEW_PASSWORD, NEW_PASSWORD);
    expect(await screen.findByText('Odkaz nie je platný')).toBeInTheDocument();
  });

  it('ADM-001 AC1: the server refusing the length is shown as text and the form stays', async () => {
    fakeFetch(() => reply(400, { code: 'PASSWORD_TOO_LONG' }));
    render(<ResetPassword />);
    await setPasswords(NEW_PASSWORD, NEW_PASSWORD);
    expect(await screen.findByText('Heslo môže mať najviac 128 znakov.')).toBeInTheDocument();
    expect(screen.getByLabelText('NOVÉ HESLO')).toBeInTheDocument();
  });

  it('ADM-001 AC1: sign-in links to the forgotten-password screen and shows the password-changed message', async () => {
    fakeFetch(() => reply(200, null));
    render(<AdminSignIn passwordChanged />);
    expect(await screen.findByRole('link', { name: 'Zabudli ste heslo?' })).toHaveAttribute('href', '/admin/forgot-password');
    expect(screen.getByRole('status')).toHaveTextContent('Heslo je zmenené');
  });

  it('ADM-001 AC1: a 2xx without the library answer is not a success', async () => {
    fakeFetch(() => new Response('<html>proxy</html>', { status: 200 }));
    render(<ResetPassword />);
    await setPasswords(NEW_PASSWORD, NEW_PASSWORD);
    expect(await screen.findByText('Heslo sa nepodarilo nastaviť. Skúste to znova.')).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalledWith({ to: '/admin/sign-in', search: { reset: true } });
  });

  it('ADM-001 AC1: a lost connection does not mark the fields invalid, a mismatch does and focuses the first', async () => {
    fakeFetch(() => {
      throw new TypeError('fetch failed');
    });
    render(<ResetPassword />);
    await setPasswords(NEW_PASSWORD, NEW_PASSWORD);
    await screen.findByText(/Nie je spojenie so serverom/);
    expect(screen.getByLabelText('NOVÉ HESLO')).toHaveAttribute('aria-invalid', 'false');
    await setPasswords(NEW_PASSWORD, 'other-test-password-not-real');
    await screen.findByText('Heslá sa nezhodujú.');
    expect(screen.getByLabelText('NOVÉ HESLO')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('NOVÉ HESLO')).toHaveFocus();
  });

  it('ADM-001 AC1: a hanging request ends with the connection error and frees the button', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fakeFetch(
        (_url, init) =>
          new Promise<Response>((_r, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('timeout', 'TimeoutError')))),
      );
      render(<ResetPassword />);
      await setPasswords(NEW_PASSWORD, NEW_PASSWORD);
      expect(await screen.findByRole('button', { name: /Ukladá sa/ })).toBeDisabled();
      await vi.advanceTimersByTimeAsync(15100);
      expect(await screen.findByText(/Nie je spojenie so serverom/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Nastaviť heslo/ })).toBeEnabled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('ADM-001 AC1: a 5xx on the reset request is an error, never the success text', async () => {
    fakeFetch(() => reply(500, { code: 'INTERNAL_SERVER_ERROR' }));
    render(<ForgotPassword />);
    await askFor(EMAIL);
    expect(await screen.findByText('Odkaz sa nepodarilo odoslať. Skúste to neskôr.')).toHaveAttribute('role', 'alert');
    expect(screen.queryByText(/Ak e-mail patrí k účtu/)).toBeNull();
  });

  it('ADM-001 AC1: a server setting problem on the reset request is an error, not "wrong e-mail"', async () => {
    for (const code of ['INVALID_ORIGIN', 'INVALID_REDIRECT_URL']) {
      fakeFetch(() => reply(403, { code }));
      const { unmount } = render(<ForgotPassword />);
      await askFor(EMAIL);
      expect(await screen.findByText('Odkaz sa nepodarilo odoslať. Skúste to neskôr.'), code).toBeInTheDocument();
      unmount();
    }
    fakeFetch(() => reply(400, { code: 'INVALID_EMAIL' }));
    render(<ForgotPassword />);
    await askFor(EMAIL);
    expect(await screen.findByText('Zadajte platný e-mail.')).toBeInTheDocument();
  });

  it('ADM-001 AC1: the sent card takes the focus when it replaces the form', async () => {
    fakeFetch(() => reply(200, { status: true }));
    render(<ForgotPassword />);
    await askFor(EMAIL);
    expect(await screen.findByRole('heading', { name: 'Skontrolujte e-mail' })).toHaveFocus();
  });

  it('ADM-001 AC1: after a lost connection on the reset the text says the password may already be changed', async () => {
    fakeFetch(() => {
      throw new TypeError('fetch failed');
    });
    render(<ResetPassword />);
    await setPasswords(NEW_PASSWORD, NEW_PASSWORD);
    expect(await screen.findByText(/Heslo sa mohlo už zmeniť: skúste sa prihlásiť/)).toBeInTheDocument();
  });
});
