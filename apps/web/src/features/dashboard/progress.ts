import { useQuery } from '@tanstack/react-query';
import type { PublicProgress } from '../../../../server/src/modules/public/schemas';
import { api } from '@/lib/api';
import { useTournamentId } from '@/lib/tournament-path';
import { dashboardKeys } from './public-api';
import { usePublicLive } from './usePublicLive';

/** DSH-016: the tournament's progress in numbers, shared by the public page and the TV. */
export type Progress = PublicProgress & { presentPlayers: number };

/** DSH-016 item 6: the player numbers are at most this old (no live event announces them). */
export const PROGRESS_RELOAD_MS = 60_000;

/** A whole number rounded down, so 100 % means every match is played. */
export function progressPercent(played: number, total: number): number {
  return total > 0 ? Math.floor((played * 100) / total) : 0;
}

async function fetchProgress(tournamentId: string, signal?: AbortSignal): Promise<Progress> {
  const res = await api.api.public.t[':tournamentId'].progress.$get({ param: { tournamentId } }, { init: { signal } });
  if (!res.ok) throw new Error('progress');
  return (await res.json()) as Progress;
}

/**
 * The progress, kept live like the tabs (DSH-001 item 2) and read again every minute. A failed read keeps the last
 * numbers; before the first good one there are none.
 */
export function useProgress(): Progress | undefined {
  const tournamentId = useTournamentId();
  const { data, refetch } = useQuery({
    queryKey: dashboardKeys.progress(tournamentId),
    queryFn: ({ signal }) => fetchProgress(tournamentId, signal),
    refetchInterval: PROGRESS_RELOAD_MS,
  });
  usePublicLive(() => void refetch({ cancelRefetch: false }));
  return data;
}
