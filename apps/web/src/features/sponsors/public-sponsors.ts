import { useQuery } from '@tanstack/react-query';
import type { PublicSponsors } from '../../../../server/src/modules/sponsors/public-routes';
import { api } from '@/lib/api';

export type PublicSponsor = PublicSponsors['sponsors'][number];

/** The tournament is in the key: one visit can open several tournaments' pages. */
export const publicSponsorsKey = (tournamentId: string) => ['public', 'sponsors', tournamentId] as const;

/** `GET /api/public/t/<id>/sponsors` (SPN-004): sorted by category, then in the organiser's order. Public fields only. */
export async function fetchPublicSponsors(tournamentId: string, signal?: AbortSignal): Promise<PublicSponsor[]> {
  const res = await api.api.public.t[':tournamentId'].sponsors.$get({ param: { tournamentId } }, { init: { signal } });
  if (!res.ok) throw new Error('sponsors');
  const body = (await res.json()) as { sponsors?: unknown } | null;
  if (!Array.isArray(body?.sponsors)) throw new Error('sponsors');
  return body.sponsors as PublicSponsor[];
}

/** Asked again every minute while the page is shown; the answer itself may be a minute old (SPN-004 item 3). */
export function usePublicSponsors(tournamentId: string) {
  return useQuery({
    queryKey: publicSponsorsKey(tournamentId),
    queryFn: ({ signal }) => fetchPublicSponsors(tournamentId, signal),
    enabled: tournamentId !== '',
    staleTime: 60_000,
    refetchInterval: 60_000,
  });
}
