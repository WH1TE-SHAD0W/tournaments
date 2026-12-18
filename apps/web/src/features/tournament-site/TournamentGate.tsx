import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { NotFoundScreen } from './NotFoundScreen';
import { fetchTournamentExists, tournamentSiteKeys } from './tournament-exists';

/**
 * The frame of every `/t/<id>/…` page (DSH-001 item 4, DSH-010): its pages show once the tournament is known to
 * exist, and the not-found screen, which reveals nothing else, when it does not. Nothing is shown while it is asked.
 */
export function TournamentGate({ tournamentId, children }: { tournamentId: string; children: ReactNode }) {
  const exists = useQuery({
    queryKey: tournamentSiteKeys.exists(tournamentId),
    queryFn: () => fetchTournamentExists(tournamentId),
    staleTime: 5 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  if (exists.isPending) return null;
  if (exists.data === false) return <NotFoundScreen />;
  return <>{children}</>;
}
