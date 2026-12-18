// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import { storePersonalLink } from '@/lib/personal-link';
import { PlayerPlaceholder } from '../PlayerPlaceholder';

const mockNavigate = vi.fn();

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mockNavigate,
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
}));

const stableT = (key: string) => key;
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: stableT,
  }),
}));

// The placeholder asks the server for the token; these tests only look at the redirect, so the answer never comes.
vi.mock('@/lib/api', () => ({
  api: { api: { player: { $get: () => new Promise(() => {}) } } },
}));

describe('REG-003 AC1: /player route reads stored personal link', () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  it('REG-003 AC1: navigates to /player?token=<stored> when ?token= is absent and localStorage has a link', async () => {
    storePersonalLink('stored_player_tok');

    render(<PlayerPlaceholder />);

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith({
        to: '/t/$tournamentId/player',
        params: { tournamentId: '' },
        search: { token: 'stored_player_tok' },
        replace: true,
      });
    });
  });

  it('REG-003 AC1: keeps explicit ?token= search parameter instead of overwriting with localStorage', () => {
    storePersonalLink('stored_player_tok');

    render(<PlayerPlaceholder searchToken="explicit_url_tok" />);

    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('REG-003 AC1: does not redirect when neither ?token= nor stored link is present', () => {
    render(<PlayerPlaceholder />);

    expect(mockNavigate).not.toHaveBeenCalled();
  });
});
