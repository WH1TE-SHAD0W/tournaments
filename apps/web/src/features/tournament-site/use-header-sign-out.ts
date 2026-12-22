import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { clearPinSession, usePinSessionRole, type PinRole } from '@/lib/pin-session-marker';
import { endOrganiserSession, organiserSessionOptions } from '../admin/organiser-session';
import { signOutBuffet } from '../buffet/buffet-api';
import { discardWaiting, keepWaiting, noteDiscarded, sendBeforeSignOut } from '../referee/sign-out-outbox';

export type SignOutRole = PinRole | 'admin';

/** SCO-001 item 8: ends this browser's referee session of the page's tournament; no match is released. */
async function signOutReferee(tournamentId: string): Promise<void> {
  const res = await api.api.referee.signout.$post({});
  // A page of the venue's Wi-Fi may answer 200 too: only the server's own answer is a sign-out.
  if ((await res.json()).success !== true) throw new Error('sign-out not confirmed');
  clearPinSession(tournamentId, 'referee');
}

/** What the page itself does around a sign-out. */
export interface PageSteps {
  beforeSignOut?: (role: SignOutRole) => unknown;
  onSignedOut?: (role: SignOutRole) => unknown;
}

/**
 * The tournament header's sign-outs (DSH-015): the sessions this browser holds on this tournament, in the order of
 * item 2, and the one action that ends one of them. The PIN session is the one the page itself has seen (`held`: a
 * referee page past the PIN, the signed-in buffet page), else the one noted at the PIN sign-in; there is at most one.
 * A failed sign-out changes nothing (item 5). `onSignedOut` is what the page does next; elsewhere the visitor stays.
 */
export function useHeaderSignOut(tournamentId: string, held: PinRole | null, page: PageSteps = {}) {
  const queryClient = useQueryClient();
  const noted = usePinSessionRole(tournamentId);
  const organiser = useQuery(organiserSessionOptions()).data === true;
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  // SCO-013 item 7: a referee sign-out on a page that stays discarded waiting actions; the header says so once.
  const [discarded, setDiscarded] = useState(false);
  const pin = held ?? noted;
  const roles: SignOutRole[] = [...(pin ? [pin] : []), ...(organiser ? (['admin'] as const) : [])];

  async function signOut(role: SignOutRole): Promise<boolean> {
    if (pending) return false;
    setPending(true);
    setFailed(false);
    setDiscarded(false);
    try {
      // SCO-013 item 5: the referee's waiting actions go out first (at most 10 s), then the session ends.
      await Promise.all([page.beforeSignOut?.(role), role === 'referee' ? sendBeforeSignOut() : undefined]);
      if (role === 'admin') {
        if (!(await endOrganiserSession(queryClient))) throw new Error('sign-out refused');
      } else if (role === 'referee') {
        await signOutReferee(tournamentId);
      } else {
        await signOutBuffet(tournamentId);
      }
    } catch {
      // DSH-015 item 5, SCO-013 item 5: a failed sign-out discards nothing; the session and the taps stay
      if (role === 'referee') keepWaiting();
      setFailed(true);
      setPending(false);
      return false;
    }
    if (role === 'referee' && discardWaiting() > 0) {
      // where the referee lands: the PIN screen a referee page opens, or this header
      if (page.onSignedOut) noteDiscarded();
      else setDiscarded(true);
    }
    await page.onSignedOut?.(role);
    // What the ended session had loaded is dropped; the page on screen looks after its own queries.
    if (role === 'referee') queryClient.removeQueries({ queryKey: ['referee'], type: 'inactive' });
    if (role === 'buffet') queryClient.removeQueries({ queryKey: ['buffet', tournamentId], type: 'inactive' });
    setPending(false);
    return true;
  }

  return { roles, signOut, pending, failed, discarded, clearFailure: () => setFailed(false) };
}
