import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { pageTournamentId } from '@/lib/tournament-path';

export const publicKeys = {
  tournament: ['public', 'tournament'] as const,
};

export interface PublicTournamentInfo {
  name: string;
  date: string;
  venue: string;
  /** ADM-002 item 1: whether the TV shows a player's used timeout (SCO-009 item 6); on when the setting is absent. */
  tvTimeoutIcon: boolean;
  /** REG-001 item 6: whether the registration window is open (DSH-012 items 6-8, DSH-006 item 3); off when absent. */
  registrationOpen: boolean;
  /** DSH-017 item 1: whether any division is completed, so the site has a Winners tab; off when absent. */
  anyCompleted: boolean;
  /** SPN-011 item 5: the bank details while support is on, otherwise null. */
  support: { iban: string; recipient: string; text: string } | null;
}

/** Name, date and place of the tournament, the TV's timeout-icon setting and whether registration is open, from `GET /api/public/tournament` (PLT-002), nothing else. */
export function useTournament() {
  // One entry per tournament (DSH-001 item 5): after a move to another tournament's site, the earlier one's bank
  // details (SPN-012) are never shown there.
  return useQuery<PublicTournamentInfo>({
    queryKey: [...publicKeys.tournament, pageTournamentId()],
    queryFn: async () => {
      const res = await api.api.public.tournament.$get();
      if (!res.ok) throw new Error('tournament');
      const { name, date, venue, tvTimeoutIcon, registrationOpen, anyCompleted, support } = (await res.json()) as PublicTournamentInfo;
      return { name, date, venue, tvTimeoutIcon: tvTimeoutIcon !== false, registrationOpen: registrationOpen === true, anyCompleted: anyCompleted === true, support: support ?? null };
    },
    staleTime: 60_000,
    // DSH-012 item 9: the registration state shown in the header is at most a minute old (only while the tab is shown).
    refetchInterval: 60_000,
  });
}

/** "NE 29. DEC": the weekday and day of the tournament's date, for the header. */
export function eventDateLabel(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  if (!m) return '';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const weekday = new Intl.DateTimeFormat('sk-SK', { weekday: 'short' }).format(d).replace('.', '');
  const month = new Intl.DateTimeFormat('sk-SK', { month: 'short' }).format(d).replace('.', '');
  return `${weekday} ${d.getDate()}. ${month}`.toUpperCase();
}
