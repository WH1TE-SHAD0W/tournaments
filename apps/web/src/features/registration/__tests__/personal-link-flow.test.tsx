// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { PlayerRegistration } from '../PlayerRegistration';
import { RegistrationConfirmation } from '../RegistrationConfirmation';
import { PERSONAL_LINK_STORAGE_KEY, storePersonalLink } from '@/lib/personal-link';

const mockNavigate = vi.fn();
const mockRegisterPost = vi.fn();

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mockNavigate,
  Link: ({
    children,
    to,
    search,
    className,
    'aria-label': ariaLabel,
  }: {
    children: React.ReactNode;
    to: string;
    search?: Record<string, string>;
    className?: string;
    'aria-label'?: string;
  }) => {
    const query = search ? `?${new URLSearchParams(search).toString()}` : '';
    return (
      <a href={`${to}${query}`} className={className} aria-label={ariaLabel}>
        {children}
      </a>
    );
  },
}));

const stableT = (key: string) => key;
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: stableT,
  }),
}));

vi.mock('@/lib/api', () => ({
  api: {
    api: {
      public: { tournament: { $get: async () => ({ json: async () => ({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: [] }) }) } },
      register: {
        $post: (...args: unknown[]) => mockRegisterPost(...args),
      },
    },
  },
}));

describe('REG-003 AC1: Registration, confirmation page, and personal link storage', () => {
// Counts the widgets the form drew: the site key arrives from the server, then the widget.
let widgetDrawn = 0;

  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    localStorage.clear();
    widgetDrawn = 0;
    vi.clearAllMocks();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29' }),
      }),
    );
    window.turnstile = {
      render: (_container, options) => {
        widgetDrawn += 1;
        options.callback('test-turnstile-token');
        return 'widget-1';
      },
      reset: vi.fn(),
      remove: () => {},
    };
  });

  it('REG-003 AC1: stores the personal link in localStorage right after registration submit', async () => {
    mockRegisterPost.mockResolvedValue({
      ok: true,
      json: async () => ({
        player: { id: 'player-1', name: 'Jakub Kováč', divisionId: null },
        personalToken: 'tok_register_12345',
      }),
    });

    const { container } = render(<PlayerRegistration />);
    await waitFor(() => expect(widgetDrawn).toBeGreaterThan(0));

    fireEvent.change(screen.getByLabelText(/nameLabel/), { target: { value: 'Jakub Kováč' } });
    fireEvent.change(screen.getByLabelText(/ageLabel/), { target: { value: '24' } });
    fireEvent.change(screen.getByLabelText(/sexLabel/), { target: { value: 'Muž' } });

    const form = container.querySelector('form')!;
    fireEvent.submit(form);

    await waitFor(() => {
      // The token is stored, not put in the address (web rules item 8).
      expect(mockNavigate).toHaveBeenCalledWith({ to: '/t/$tournamentId/register/confirmation', params: { tournamentId: '' } });
    });

    expect(localStorage.getItem(PERSONAL_LINK_STORAGE_KEY)).toBe(
      '/player?token=tok_register_12345',
    );
  });

  it('REG-003 AC1: confirmation page stores the link from player.token and displays URL + QR code', () => {
    render(
      <RegistrationConfirmation
        player={{
          name: 'Mária Horváthová',
          token: 'tok_confirm_999',
        }}
      />,
    );

    expect(localStorage.getItem(PERSONAL_LINK_STORAGE_KEY)).toBe('/player?token=tok_confirm_999');
    expect(screen.getByText(`${window.location.origin}/player?token=tok_confirm_999`)).toBeTruthy();

    const profileLink = screen.getByRole('link', { name: /openProfileLink/ });
    expect(profileLink.getAttribute('href')).toBe('/t/$tournamentId/player?token=tok_confirm_999');

    const qrSvg = document.querySelector('svg[aria-label="qrCardTitle"]');
    expect(qrSvg).toBeTruthy();
  });

  it('REG-003 AC1: confirmation page reads the personal link from localStorage when player.token is absent', () => {
    storePersonalLink('tok_from_storage_777');

    render(
      <RegistrationConfirmation
        player={{
          name: 'Peter Novák',
        }}
      />,
    );

    expect(
      screen.getByText(`${window.location.origin}/player?token=tok_from_storage_777`),
    ).toBeTruthy();
    const profileLink = screen.getByRole('link', { name: /openProfileLink/ });
    expect(profileLink.getAttribute('href')).toBe('/t/$tournamentId/player?token=tok_from_storage_777');
  });
});
