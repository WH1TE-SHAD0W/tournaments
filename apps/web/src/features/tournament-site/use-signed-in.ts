import { useQuery } from '@tanstack/react-query';
import { useStoredPersonalLink } from '@/lib/personal-link';
import { hasPinSession } from '@/lib/pin-session-marker';
import { hasSession } from '../admin/auth-api';

/**
 * DSH-012 item 8 (#1226): whether the visitor counts as signed in, so the header shows nothing about registration.
 * Default (settled 2026-12-19): this browser holds a personal link of this tournament (REG-003), a referee or buffet PIN
 * session opened here for this tournament (SCO-001, BUF-011; `lib/pin-session-marker.ts`), or any admin session
 * (ADM-001). The link and the PIN note answer at once, with no request; otherwise the admin check
 * (`/api/auth/get-session`, which answers 200 with no session) runs once and is kept for five minutes. `undefined`
 * until known.
 */
export function useSignedIn(tournamentId: string): boolean | undefined {
  const { personalLink } = useStoredPersonalLink();
  // The stored link is already this page's tournament's (lib/personal-link.ts ignores a link of another tournament).
  const local = personalLink !== null || hasPinSession(tournamentId);
  const admin = useQuery({
    queryKey: ['public', 'signed-in', 'admin'] as const,
    queryFn: hasSession,
    enabled: !local && tournamentId !== '',
    staleTime: 5 * 60_000,
    retry: false,
  });
  if (local) return true;
  return admin.data;
}
