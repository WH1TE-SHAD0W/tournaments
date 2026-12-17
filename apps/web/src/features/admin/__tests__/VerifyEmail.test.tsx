// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { VerifyEmail } from '../VerifyEmail';
import { AdminSignIn } from '../AdminSignIn';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useRouter: () => ({ history: { push: vi.fn() } }),
  Link: ({ children, to, search, className }: { children: React.ReactNode; to: string; search?: Record<string, unknown>; className?: string }) => (
    <a href={`${to}${search ? `?${new URLSearchParams(Object.entries(search).map(([k, v]) => [k, String(v)])).toString()}` : ''}`} className={className}>
      {children}
    </a>
  ),
}));

const EMAIL = 'sprava@example.test';
const reply = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });

describe('ADM-001 AC1: email verification landing', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('ADM-001 AC1: only our own marker without an error means verified, with a link to sign-in', () => {
    render(<VerifyEmail verified />);
    expect(screen.getByText('E-mail je overený')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Prihlásiť sa/ })).toHaveAttribute('href', '/admin/sign-in');
  });

  it('ADM-001 AC1: a visit without the marker never claims the email is verified, it asks for a new link', () => {
    render(<VerifyEmail />);
    expect(screen.queryByText('E-mail je overený')).toBeNull();
    expect(screen.getByRole('button', { name: /Poslať odkaz/ })).toBeInTheDocument();
    // Opened directly, the page cannot know the address is unverified: the heading is neutral.
    expect(screen.queryByText(/ešte nie je overený/)).toBeNull();
    expect(screen.getByRole('heading', { name: 'Nový odkaz na overenie' })).toBeInTheDocument();
  });

  it('ADM-001 AC1: an error wins over the marker', () => {
    render(<VerifyEmail verified error="TOKEN_EXPIRED" />);
    expect(screen.queryByText('E-mail je overený')).toBeNull();
    expect(screen.getByText('Odkaz nie je platný')).toBeInTheDocument();
  });

  it('ADM-001 AC1: an expired or invalid link asks for a new one through send-verification-email', async () => {
    const m = vi.fn(async (_url: string, _init?: RequestInit) => reply(200, { status: true }));
    vi.stubGlobal('fetch', m);
    render(<VerifyEmail error="TOKEN_EXPIRED" />);
    expect(screen.getByText('Odkaz nie je platný')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('E-MAIL'), { target: { value: EMAIL } });
    fireEvent.click(screen.getByRole('button', { name: /Poslať odkaz/ }));
    expect(await screen.findByRole('status')).toHaveTextContent('Ak e-mail patrí k účtu');
    expect(m.mock.calls[0][0]).toBe('/api/auth/send-verification-email');
    expect(JSON.parse(m.mock.calls[0][1]!.body as string)).toEqual({ email: EMAIL, callbackURL: '/admin/verify-email?verified=true' });
  });

  it('ADM-001 AC1: a 5xx on the request is an error, not the success text', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(500, {})));
    render(<VerifyEmail />);
    fireEvent.change(screen.getByLabelText('E-MAIL'), { target: { value: EMAIL } });
    fireEvent.click(screen.getByRole('button', { name: /Poslať odkaz/ }));
    expect(await screen.findByText('Odkaz sa nepodarilo odoslať. Skúste to neskôr.')).toBeInTheDocument();
  });

  it('ADM-001 AC1: the sign-in refusal EMAIL_NOT_VERIFIED links to the verification screen', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (url === '/api/auth/get-session' ? reply(200, null) : reply(403, { code: 'EMAIL_NOT_VERIFIED' }))));
    render(<AdminSignIn />);
    fireEvent.change(await screen.findByLabelText('E-MAIL'), { target: { value: EMAIL } });
    fireEvent.change(screen.getByLabelText('HESLO'), { target: { value: 'test-password-not-real' } });
    fireEvent.click(screen.getByRole('button', { name: /Prihlásiť sa/ }));
    expect(await screen.findByRole('link', { name: 'Poslať overovací odkaz znova' })).toHaveAttribute('href', '/admin/verify-email');
  });

  it('ADM-001 AC1: refused requests are told apart by code, not by status class', async () => {
    const cases: Array<[number, string, RegExp]> = [
      [400, 'INVALID_EMAIL', /Zadajte platný e-mail/],
      [400, 'EMAIL_ALREADY_VERIFIED', /E-mail je už overený/],
      [400, 'EMAIL_MISMATCH', /nepatrí k prihlásenému účtu/],
      [403, 'INVALID_ORIGIN', /Odkaz sa nepodarilo odoslať/],
      [403, 'INVALID_CALLBACK_URL', /Odkaz sa nepodarilo odoslať/],
    ];
    for (const [status, code, text] of cases) {
      vi.stubGlobal('fetch', vi.fn(async () => reply(status, { code })));
      const { unmount } = render(<VerifyEmail />);
      fireEvent.change(screen.getByLabelText('E-MAIL'), { target: { value: EMAIL } });
      fireEvent.click(screen.getByRole('button', { name: /Poslať odkaz/ }));
      expect(await screen.findByText(text), code).toBeInTheDocument();
      unmount();
    }
  });

  it('ADM-001 AC1: the result card takes the focus when it replaces the form', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(200, { status: true })));
    render(<VerifyEmail />);
    fireEvent.change(screen.getByLabelText('E-MAIL'), { target: { value: EMAIL } });
    fireEvent.click(screen.getByRole('button', { name: /Poslať odkaz/ }));
    const heading = await screen.findByRole('heading', { name: 'Skontrolujte e-mail' });
    expect(heading).toHaveFocus();
  });
});
