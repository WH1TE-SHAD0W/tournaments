import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

/** A row of `/turnaje`: what `GET /api/public/tournaments` returns (DSH-009 item 3), nothing else. */
export interface PublicTournamentListItem {
  id: string;
  name: string;
  venue: string;
  date: string;
}

export const startKeys = {
  tournaments: ['public', 'tournaments'] as const,
};

/**
 * The public tournament list (DSH-009), loaded when the page opens and not updated live (item 4).
 * The server sorts it (newest date first, then by name in Slovak order); the page keeps that order.
 */
export function usePublicTournaments() {
  return useQuery<PublicTournamentListItem[]>({
    queryKey: startKeys.tournaments,
    queryFn: async () => {
      const res = await api.api.public.tournaments.$get();
      if (!res.ok) throw new Error('tournaments');
      const body = (await res.json()) as { tournaments: PublicTournamentListItem[] };
      return body.tournaments.map(({ id, name, venue, date }) => ({ id, name, venue, date }));
    },
    refetchOnWindowFocus: false,
  });
}

/** The public site of one tournament opens on its Tables tab (DSH-001, DSH-009 item 2). */
export function tournamentTablesHref(id: string): string {
  return `/t/${encodeURIComponent(id)}/tables`;
}
