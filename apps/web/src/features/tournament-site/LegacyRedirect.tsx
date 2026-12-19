import { useEffect } from 'react';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { fetchSoleTournamentId } from '../start/public-tournaments';

/**
 * An old global address (`/referee`, `/register`, `/player`) from before every tournament had its own routes
 * (PLT-014 item 2): with exactly one active tournament it goes to that tournament's page of the same name, keeping the
 * query string (a personal link's `?token=`); with several or none it opens the tournament list and never guesses.
 * The move replaces the old address in the history, so Back does not bounce. Shows nothing while it asks.
 */
export function LegacyRedirect({ page }: { page: 'referee' | 'register' | 'player' }) {
  const navigate = useNavigate();
  const search = useLocation({ select: (l) => l.searchStr });
  useEffect(() => {
    let live = true;
    void fetchSoleTournamentId().then((id) => {
      if (!live) return;
      const href = id ? `/t/${encodeURIComponent(id)}/${page}${search}` : '/turnaje';
      void navigate({ href, replace: true });
    });
    return () => {
      live = false;
    };
  }, [navigate, page, search]);
  return null;
}
