import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { RefereePinScreen } from '../pin';

const mockNavigate = vi.fn();
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mockNavigate,
  Link: ({ children, to, className, 'aria-label': ariaLabel }: { children: React.ReactNode; to: string; className?: string; 'aria-label'?: string }) => (
    <a href={to} className={className} aria-label={ariaLabel}>
      {children}
    </a>
  ),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, fallback: string) => fallback,
  }),
}));

describe('SCO-001 AC1 & SCO-001 AC4 & ADM-004 AC1: Referee PIN Screen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it('SCO-001 AC4: asks for PIN only with no referee name input', () => {
    render(<RefereePinScreen />);
    expect(screen.getByLabelText(/spoločný pin/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/meno rozhodcu/i)).not.toBeInTheDocument();
  });

  it('ADM-004 AC1: supports 4 to 8 digits PIN entry and strips non-digits', () => {
    render(<RefereePinScreen />);
    const input = screen.getByLabelText(/spoločný pin/i) as HTMLInputElement;
    expect(input.maxLength).toBe(8);

    fireEvent.change(input, { target: { value: '1234abcd567899' } });
    expect(input.value).toBe('12345678');
  });

  it('validates PIN length < 4 characters and shows error', async () => {
    render(<RefereePinScreen />);
    const input = screen.getByLabelText(/spoločný pin/i);
    const submitButton = screen.getByRole('button', { name: /pokračovať k stolom/i });

    fireEvent.change(input, { target: { value: '123' } });
    fireEvent.click(submitButton);

    expect(await screen.findByRole('alert')).toHaveTextContent(/PIN musí mať 4 až 8 číslic/i);
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('handles POST /api/referee/signin success and navigates', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ success: true }),
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<RefereePinScreen />);
    const input = screen.getByLabelText(/spoločný pin/i);
    const submitButton = screen.getByRole('button', { name: /pokračovať k stolom/i });

    fireEvent.change(input, { target: { value: '2468' } });
    fireEvent.click(submitButton);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/referee/signin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '2468' }),
      });
      expect(mockNavigate).toHaveBeenCalledWith({ to: '/referee' });
    });
  });

  it('handles 401 Unauthorized response', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<RefereePinScreen />);
    const input = screen.getByLabelText(/spoločný pin/i);
    const submitButton = screen.getByRole('button', { name: /pokračovať k stolom/i });

    fireEvent.change(input, { target: { value: '9999' } });
    fireEvent.click(submitButton);

    expect(await screen.findByRole('alert')).toHaveTextContent(/PIN nesúhlasí/i);
  });

  it('handles 429 Rate Limit response', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<RefereePinScreen />);
    const input = screen.getByLabelText(/spoločný pin/i);
    const submitButton = screen.getByRole('button', { name: /pokračovať k stolom/i });

    fireEvent.change(input, { target: { value: '2468' } });
    fireEvent.click(submitButton);

    expect(await screen.findByRole('alert')).toHaveTextContent(/Príliš veľa nesprávnych pokusov/i);
  });

  it('handles 400 / general error response', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<RefereePinScreen />);
    const input = screen.getByLabelText(/spoločný pin/i);
    const submitButton = screen.getByRole('button', { name: /pokračovať k stolom/i });

    fireEvent.change(input, { target: { value: '2468' } });
    fireEvent.click(submitButton);

    expect(await screen.findByRole('alert')).toHaveTextContent(/Pri prihlásení došlo k chybe/i);
  });
});
