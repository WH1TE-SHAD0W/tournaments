import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { translateErrorCode } from '@/lib/i18n';
import { getSessionState, signOut, type SessionState } from './auth-api';
import { AuthShell } from './AuthShell';
import { setOrganiserSession } from './organiser-session';
import { currentAdminPath, SESSION_KEY } from './session';

/**
 * Wraps every /admin screen (ADM-001 item 2). Shows nothing of the console until a session is confirmed; sends a
 * signed-out visitor to sign-in with the page asked for; keeps checking so a session that ends while a screen is
 * open sends the visitor out too, without the page (ADM-011 item 9). An unreachable server shows its own state, never the
 * sign-in form. An organiser account that a platform admin has not approved sees why instead of the console (ADM-009
 * items 2 and 7).
 */
export function AdminGuard({ children }: { children: ReactNode }) {
  const { t } = useTranslation('admin');
  const navigate = useNavigate();
  const location = useLocation();
  const seenSignedIn = useRef(false);
  const queryClient = useQueryClient();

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
    if (state === 'signed-in' || state === 'pending' || state === 'rejected') seenSignedIn.current = true;
    // The headers outside the console learn of a sign-in or an ended session here (DSH-014 item 3).
    if (state !== undefined) setOrganiserSession(queryClient, state !== 'signed-out');
  }, [state, queryClient]);

  useEffect(() => {
    if (state !== 'signed-out') return;
    const path = window.location.pathname;
    // Already on its way out: a late run on the sign-in address must not send the visitor again without `next`.
    if (path === '/admin/sign-in') return;
    const ended = seenSignedIn.current ? true : undefined;
    // ADM-011 item 9: a session that ends does not keep the page, so the next sign-in opens the tournament list. Sign-in
    // returns only to a page that a signed-out visitor asked for.
    const asked = ended ? null : currentAdminPath();
    void navigate({ to: '/admin/sign-in', search: { next: asked ?? undefined, ended }, replace: true });
  }, [state, navigate, location.href]);

  if (state === 'signed-in') return <>{children}</>;
  if (state === 'pending' || state === 'rejected') {
    return <AccountNotApproved state={state} checking={query.isFetching} onCheck={() => void query.refetch()} />;
  }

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

/**
 * A signed-in organiser account that waits for approval (`pending`) or was not approved (`rejected`), ADM-009 items 2
 * and 7. Composed from the guard's own cards (ADR 0015). The guard keeps checking every minute, so an approval opens the
 * console by itself; the button checks at once. Signing out leaves for the sign-in page.
 */
function AccountNotApproved({ state, checking, onCheck }: { state: 'pending' | 'rejected'; checking: boolean; onCheck: () => void }) {
  const { t } = useTranslation('admin');
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [signingOut, setSigningOut] = useState(false);
  const [signOutFailed, setSignOutFailed] = useState(false);
  const key = state === 'pending' ? 'pending' : 'rejected';

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    setSignOutFailed(false);
    const done = await signOut();
    setSigningOut(false);
    if (!done) {
      setSignOutFailed(true);
      return;
    }
    await navigate({ to: '/admin/sign-in', replace: true });
    queryClient.removeQueries({ queryKey: ['admin'] });
    setOrganiserSession(queryClient, false);
  }

  return (
    <AuthShell kicker={t('guard.kicker')} title={t(`account.${key}.title`)} subtitle={t(`account.${key}.subtitle`)}>
      <div className="admin-signin-card">
        <h2>{t(`account.${key}.heading`)}</h2>
        <p className="admin-signin-lead" role="status">
          {translateErrorCode(state === 'pending' ? 'ACCOUNT_PENDING' : 'ACCOUNT_REJECTED')}
        </p>
        <p className="admin-signin-lead">{t(`account.${key}.text`)}</p>
        {state === 'pending' && (
          <button
            type="button"
            className="admin-signin-submit"
            aria-disabled={checking}
            onClick={() => {
              if (!checking) onCheck();
            }}
          >
            {checking ? t('guard.retrying') : t('account.pending.check')}
          </button>
        )}
        <button type="button" className="admin-signin-secondary" onClick={() => void handleSignOut()} disabled={signingOut}>
          {t('signIn.signOut')}
        </button>
        <p className="admin-signin-error" role="alert">
          {signOutFailed ? t('signIn.error.signOut') : ''}
        </p>
      </div>
    </AuthShell>
  );
}
