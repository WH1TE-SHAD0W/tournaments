import { useState } from 'react';
import { queryOptions, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { hasSession, signOut } from './auth-api';

/**
 * Whether this browser holds an organiser session, as the headers outside the console know it (DSH-012 item 8,
 * DSH-014 item 3): `/api/auth/get-session`, which answers 200 without a session, kept for five minutes. Its key does
 * not start with `admin`, so a console sign-out must correct it with `setOrganiserSession`.
 */
export const organiserSessionOptions = () =>
  queryOptions({
    queryKey: ['public', 'signed-in', 'admin'] as const,
    queryFn: hasSession,
    staleTime: 5 * 60_000,
    retry: false,
  });

/** A sign-in or sign-out in this tab updates what the headers know at once (DSH-014 item 3). */
export function setOrganiserSession(queryClient: QueryClient, signedIn: boolean): void {
  const { queryKey } = organiserSessionOptions();
  // An answer still on its way was given before the change.
  void queryClient.cancelQueries({ queryKey });
  queryClient.setQueryData(queryKey, signedIn);
}

/** Ends the organiser session (DSH-015 item 3); false when it failed, and then nothing has changed. */
export async function endOrganiserSession(queryClient: QueryClient): Promise<boolean> {
  if (!(await signOut())) return false;
  setOrganiserSession(queryClient, false);
  // The console's answers belong to the ended session. A console opened meanwhile finds out by its own check.
  queryClient.removeQueries({ queryKey: ['admin'], type: 'inactive' });
  return true;
}

/** The platform header's organiser sign-out (DSH-015 items 3 and 5): it stays on the page; a failure changes nothing. */
export function useOrganiserSignOut() {
  const queryClient = useQueryClient();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  async function run(button: HTMLElement) {
    if (pending) return;
    setPending(true);
    setFailed(false);
    const link = button.previousElementSibling as HTMLElement | null;
    const done = await endOrganiserSession(queryClient);
    setPending(false);
    if (!done) setFailed(true);
    // The button is about to go: a keyboard user continues from the organiser link beside it.
    else if (document.activeElement === button) link?.focus();
  }
  return { signOut: (button: HTMLElement) => void run(button), pending, failed };
}
