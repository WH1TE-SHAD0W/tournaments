// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { SignUp } from '../SignUp';
import { AdminSignIn } from '../AdminSignIn';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useRouter: () => ({ history: { push: vi.fn() } }),
  Link: ({ children, to, className }: { children: React.ReactNode; to: string; className?: string }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
}));

/** A password made for this run only (never a literal); `length` characters. */
const password = (length: number) => Array.from(crypto.getRandomValues(new Uint8Array(length)), (b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');

const reply = (status: number, body: unknown, headers?: Record<string, string>) => new Response(JSON.stringify(body), { status, headers });

function fill(values: { name?: string; email?: string; password?: string; repeat?: string }) {
  if (values.name !== undefined) fireEvent.change(screen.getByLabelText('MENO'), { target: { value: values.name } });
  if (values.email !== undefined) fireEvent.change(screen.getByLabelText('E-MAIL'), { target: { value: values.email } });
  if (values.password !== undefined) fireEvent.change(screen.getByLabelText('HESLO'), { target: { value: values.password } });
  if (values.repeat !== undefined) fireEvent.change(screen.getByLabelText('HESLO ZNOVA'), { target: { value: values.repeat } });
  fireEvent.click(screen.getByRole('button', { name: /Vytvoriť účet/ }));
}

describe('ADM-009: organiser sign-up page', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('ADM-009 AC1: the sign-in page links to the sign-up page', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(200, null)));
    render(<AdminSignIn />);
    const link = await screen.findByRole('link', { name: 'Nemáte účet? Zaregistrujte sa ako organizátor' });
    expect(link).toHaveAttribute('href', '/admin/sign-up');
  });

  it('ADM-009 AC1: sends name, email and password once, with the verification page as the callback, and asks to check the email', async () => {
    const pw = password(12);
    const fetchMock = vi.fn(async () => reply(200, { status: true }));
    vi.stubGlobal('fetch', fetchMock);
    render(<SignUp />);
    fill({ name: ' Mária Kováčová ', email: 'maria@example.test', password: pw, repeat: pw });
    expect(await screen.findByRole('heading', { name: 'Skontrolujte e-mail' })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/auth/sign-up/email');
    expect(JSON.parse(init.body as string)).toEqual({ name: 'Mária Kováčová', email: 'maria@example.test', password: pw, callbackURL: '/admin/email-verified' });
    expect(screen.getByRole('status')).toHaveTextContent('pošleme vám odkaz na overenie e-mailu');
    // The password is not kept anywhere on the page.
    expect(document.body.innerHTML).not.toContain(pw);
  });

  it('ADM-009 AC1: the password limits of ADM-001 item 4 are checked before sending (11 refused, 12 and 128 sent, 129 refused)', async () => {
    const fetchMock = vi.fn(async () => reply(200, { status: true }));
    vi.stubGlobal('fetch', fetchMock);
    render(<SignUp />);
    const short = password(11);
    fill({ name: 'Jozef Horváth', email: 'jozef@example.test', password: short, repeat: short });
    expect(screen.getByRole('alert')).toHaveTextContent('Heslo musí mať aspoň 12 znakov.');
    expect(screen.getByLabelText('HESLO')).toHaveAttribute('aria-invalid', 'true');
    const long = password(129);
    fill({ password: long, repeat: long });
    expect(screen.getByRole('alert')).toHaveTextContent('Heslo môže mať najviac 128 znakov.');
    expect(fetchMock).not.toHaveBeenCalled();
    const max = password(128);
    fill({ password: max, repeat: max });
    await screen.findByRole('heading', { name: 'Skontrolujte e-mail' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('ADM-009 AC1: an empty name, a wrong email and a repeat that differs are named and nothing is sent', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(<SignUp />);
    const pw = password(14);
    fill({ name: '   ', email: 'peter@example.test', password: pw, repeat: pw });
    expect(screen.getByRole('alert')).toHaveTextContent('Zadajte meno.');
    expect(screen.getByLabelText('MENO')).toHaveFocus();
    fill({ name: 'Peter Novák', email: 'peter-example.test' });
    expect(screen.getByRole('alert')).toHaveTextContent('Zadajte platný e-mail.');
    fill({ email: 'peter@example.test', repeat: `${pw}x` });
    expect(screen.getByRole('alert')).toHaveTextContent('Heslá sa nezhodujú.');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('ADM-009 AC3: over the limit the page says to try again later (429)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(429, { code: 'RATE_LIMITED', retryAfter: 1800 }, { 'Retry-After': '1800' })));
    render(<SignUp />);
    const pw = password(16);
    fill({ name: 'Martin Tóth', email: 'martin@example.test', password: pw, repeat: pw });
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Príliš veľa pokusov. Skúste to znova o 30 minút.'));
    expect(screen.queryByRole('heading', { name: 'Skontrolujte e-mail' })).toBeNull();
  });

  it('ADM-009 AC5: the answer for an email that already has an account is the same page as for a new one', async () => {
    // The server answers `{status: true}` in both cases; the page has one card for it and never says which.
    vi.stubGlobal('fetch', vi.fn(async () => reply(200, { status: true })));
    render(<SignUp />);
    const pw = password(12);
    fill({ name: 'Lucia Szabová', email: 'lucia@example.test', password: pw, repeat: pw });
    await screen.findByRole('heading', { name: 'Skontrolujte e-mail' });
    expect(document.body.textContent).toContain('Ak sa účet dá vytvoriť');
    expect(document.body.textContent).not.toMatch(/už existuje|už je zaregistrovaný/);
  });

  it('ADM-009 AC1: a lost connection or a server failure is said, and the form stays filled', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('offline'))));
    render(<SignUp />);
    const pw = password(12);
    fill({ name: 'Zuzana Balážová', email: 'zuzana@example.test', password: pw, repeat: pw });
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Nie je spojenie so serverom.'));
    vi.stubGlobal('fetch', vi.fn(async () => reply(500, { code: 'INTERNAL_ERROR' })));
    fireEvent.click(screen.getByRole('button', { name: /Vytvoriť účet/ }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Účet sa nepodarilo vytvoriť.'));
    expect(screen.getByLabelText('MENO')).toHaveValue('Zuzana Balážová');
  });
});
