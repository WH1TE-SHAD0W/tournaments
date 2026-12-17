import { useEffect, useRef, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { getSessionState, type SessionState } from './auth-api';
import { AuthShell } from './AuthShell';
import { clearAdminData } from './admin-api';
import { currentAdminPath, SESSION_KEY } from './session';

/**
 * Wraps every /admin screen (ADM-001 item 2). Shows nothing of the console until a session is confirmed; sends a
 * signed-out visitor to sign-in with the page asked for; keeps checking so a session that ends while a screen is
 * open sends the visitor out too. An unreachable server shows its own state, never the sign-in form.
 */
export function AdminGuard({ children }: { children: ReactNode }) {
  const { t } = useTranslation('admin');
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const seenSignedIn = useRef(false);
  const redirected = useRef(false);

  const query = useQuery<SessionState>({
    queryKey: SESSION_KEY,
    queryFn: async () => {
      const state = await getSessionState();
      if (state === 'unreachable') throw new Error('unreachable');
      return state;
    },
    retry: false,
    // Without this the check would wait forever when the browser thinks it is offline.
    networkMode: 'always',
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    refetchInterval: 60_000,
  });

  const state = query.data;

  useEffect(() => {
    if (state === 'signed-in') {
      seenSignedIn.current = true;
      redirected.current = false;
    }
  }, [state]);

  useEffect(() => {
    if (state !== 'signed-out') return;
    // The session is over (401, expiry or sign-out in another tab): nothing cached for the admin outlives it.
    clearAdminData(queryClient, { keepSession: true });
    // Once per signed-out episode: a change of the address while we leave must not read the return page again.
    if (redirected.current) return;
    redirected.current = true;
    const next = currentAdminPath();
    void navigate({
      to: '/admin/sign-in',
      search: { next: next ?? undefined, ended: seenSignedIn.current ? true : undefined },
      replace: true,
    });
  }, [state, navigate, queryClient]);

  if (state === 'signed-in') return <>{children}</>;

  // A failed check while nothing is known yet: say so, with a way to try again. The card and the focused
  // button stay while it retries (aria-disabled keeps the focus), so the 60 s recheck does not flicker.
  if (query.errorUpdateCount > 0 && state === undefined) {
    return (
      <AuthShell kicker={t('guard.kicker')} title={t('guard.unreachableTitle')} subtitle={t('guard.unreachableText')}>
        <div className="admin-signin-card" role="alert">
          <p className="admin-signin-lead">{t('guard.unreachableHint')}</p>
          <button
            type="button"
            className="admin-signin-submit"
            aria-disabled={query.isFetching}
            onClick={() => {
              if (!query.isFetching) void query.refetch();
            }}
          >
            {query.isFetching ? t('guard.retrying') : t('guard.retry')}
          </button>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell kicker={t('guard.kicker')} title={t('guard.checkingTitle')} subtitle={t('guard.checkingSubtitle')}>
      <div className="admin-signin-card" role="status">
        <p className="admin-signin-lead">{t('guard.checking')}</p>
      </div>
    </AuthShell>
  );
}
