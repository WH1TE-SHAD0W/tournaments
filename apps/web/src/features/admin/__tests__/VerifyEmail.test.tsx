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

  it('ADM-001 AC1: a link without an error means verified, with a link to sign-in', () => {
    render(<VerifyEmail />);
    expect(screen.getByText('E-mail je overený')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Prihlásiť sa/ })).toHaveAttribute('href', '/admin/sign-in');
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
    expect(JSON.parse(m.mock.calls[0][1]!.body as string)).toEqual({ email: EMAIL, callbackURL: '/admin/verify-email' });
  });

  it('ADM-001 AC1: a 5xx on the request is an error, not the success text', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(500, {})));
    render(<VerifyEmail needed />);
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
    expect(await screen.findByRole('link', { name: 'Poslať overovací odkaz znova' })).toHaveAttribute('href', '/admin/verify-email?needed=true');
  });
});
