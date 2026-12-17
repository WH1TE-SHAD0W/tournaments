// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { AdminSignIn } from '../AdminSignIn';

const mockNavigate = vi.fn();
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mockNavigate,
  Link: ({ children, to, className }: { children: React.ReactNode; to: string; className?: string }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
}));

const EMAIL = 'sprava@example.test';
const PASSWORD = 'test-password-not-real';

function reply(status: number, body: unknown = {}, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers });
}

/** Fakes the server: first get-session, then whatever the sign-in/out calls are given. */
function fakeServer(opts: {
  session?: unknown;
  signIn?: () => Promise<Response> | Response;
  signOut?: () => Response;
}) {
  const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
    if (url === '/api/auth/get-session') return reply(200, opts.session ?? null);
    if (url === '/api/auth/sign-in/email') return opts.signIn!();
    if (url === '/api/auth/sign-out') return opts.signOut!();
    throw new Error(`unexpected ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

async function fillAndSubmit() {
  fireEvent.change(await screen.findByLabelText('E-MAIL'), { target: { value: EMAIL } });
  fireEvent.change(screen.getByLabelText('HESLO'), { target: { value: PASSWORD } });
  fireEvent.click(screen.getByRole('button', { name: /Prihlásiť sa/ }));
}

describe('ADM-001 AC1: admin sign-in screen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('ADM-001 AC1: labelled fields carry the autocomplete attributes for a password manager', async () => {
    fakeServer({});
    render(<AdminSignIn />);
    const email = await screen.findByLabelText('E-MAIL');
    const password = screen.getByLabelText('HESLO');
    expect(email).toHaveAttribute('autocomplete', 'username');
    expect(password).toHaveAttribute('autocomplete', 'current-password');
    expect(password).toHaveAttribute('type', 'password');
  });

  it('ADM-001 AC1: sends email and password in the body and goes to the admin page', async () => {
    const fetchMock = fakeServer({ signIn: () => reply(200, { token: 'x' }) });
    render(<AdminSignIn />);
    await fillAndSubmit();
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/admin' }));
    const call = fetchMock.mock.calls.find((c) => c[0] === '/api/auth/sign-in/email');
    expect(call).toBeDefined();
    const init = call![1]!;
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ email: EMAIL, password: PASSWORD });
    expect(String(call![0])).not.toContain(PASSWORD);
  });

  it('ADM-001 AC1: the password never reaches storage', async () => {
    fakeServer({ signIn: () => reply(200, {}) });
    render(<AdminSignIn />);
    await fillAndSubmit();
    await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
    expect(JSON.stringify({ ...localStorage })).not.toContain(PASSWORD);
    expect(JSON.stringify({ ...sessionStorage })).not.toContain(PASSWORD);
  });

  it('ADM-001 AC1: a wrong email and a wrong password get the same message, announced as text', async () => {
    fakeServer({ signIn: () => reply(401, { code: 'INVALID_EMAIL_OR_PASSWORD' }) });
    render(<AdminSignIn />);
    await fillAndSubmit();
    const alert = await screen.findByText('E-mail alebo heslo nesúhlasí.');
    expect(alert).toHaveAttribute('role', 'alert');
    expect(screen.getByLabelText('HESLO')).toHaveValue('');
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('ADM-001 AC1: too many attempts shows the waiting time the server gives', async () => {
    fakeServer({ signIn: () => reply(429, {}, { 'X-Retry-After': '120' }) });
    render(<AdminSignIn />);
    await fillAndSubmit();
    expect(await screen.findByText('Príliš veľa pokusov. Skúste to znova o 2 minúty.')).toBeInTheDocument();
  });

  it('ADM-001 AC1: too many attempts without a waiting time still says so', async () => {
    fakeServer({ signIn: () => reply(429) });
    render(<AdminSignIn />);
    await fillAndSubmit();
    expect(await screen.findByText('Príliš veľa pokusov. Skúste to neskôr.')).toBeInTheDocument();
  });

  it('ADM-001 AC1: no connection is told apart from a wrong password', async () => {
    fakeServer({
      signIn: () => {
        throw new TypeError('fetch failed');
      },
    });
    render(<AdminSignIn />);
    await fillAndSubmit();
    expect(await screen.findByText(/Nie je spojenie so serverom/)).toBeInTheDocument();
  });

  it('ADM-001 AC1: an unverified email says to verify it', async () => {
    fakeServer({ signIn: () => reply(403, { code: 'EMAIL_NOT_VERIFIED' }) });
    render(<AdminSignIn />);
    await fillAndSubmit();
    expect(await screen.findByText(/E-mail ešte nie je overený/)).toBeInTheDocument();
  });

  it('ADM-001 AC1: a double tap sends one request while it is sending', async () => {
    let release: (r: Response) => void = () => {};
    const fetchMock = fakeServer({ signIn: () => new Promise<Response>((r) => (release = r)) });
    render(<AdminSignIn />);
    await fillAndSubmit();
    const button = await screen.findByRole('button', { name: /Prihlasuje sa/ });
    expect(button).toBeDisabled();
    fireEvent.submit(button.closest('form')!);
    expect(fetchMock.mock.calls.filter((c) => c[0] === '/api/auth/sign-in/email')).toHaveLength(1);
    release(reply(200));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
  });

  it('ADM-001 AC1: empty fields are refused without a request', async () => {
    const fetchMock = fakeServer({});
    render(<AdminSignIn />);
    fireEvent.click(await screen.findByRole('button', { name: /Prihlásiť sa/ }));
    expect(await screen.findByText('Zadajte e-mail a heslo.')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some((c) => c[0] === '/api/auth/sign-in/email')).toBe(false);
  });

  it('ADM-001 AC1: an already signed-in admin can continue or sign out', async () => {
    fakeServer({ session: { session: { id: 's' }, user: { id: 'u' } }, signOut: () => reply(200, { success: true }) });
    render(<AdminSignIn />);
    expect(await screen.findByText('Už ste prihlásený')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Pokračovať do správy/ })).toHaveAttribute('href', '/admin');
    fireEvent.click(screen.getByRole('button', { name: 'Odhlásiť sa' }));
    expect(await screen.findByLabelText('E-MAIL')).toBeInTheDocument();
  });
});
