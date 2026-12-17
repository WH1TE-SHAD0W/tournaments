import './sign-in.css';

import { useEffect, useRef, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { getSessionState, type SessionState } from './auth-api';
import { safeAdminPath, SESSION_KEY } from './session';

/**
 * Wraps every /admin screen (ADM-001 item 2). Shows nothing of the console until a session is confirmed; sends a
 * signed-out visitor to sign-in with the page asked for; keeps checking so a session that ends while a screen is
 * open sends the visitor out too. An unreachable server shows its own state, never the sign-in form.
 */
export function AdminGuard({ children }: { children: ReactNode }) {
  const { t } = useTranslation('admin');
  const navigate = useNavigate();
  const location = useLocation();
  const seenSignedIn = useRef(false);

  const query = useQuery<SessionState>({
    queryKey: SESSION_KEY,
    queryFn: async () => {
      const state = await getSessionState();
      if (state === 'unreachable') throw new Error('unreachable');
      return state;
    },
    retry: false,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    refetchInterval: 60_000,
  });

  const state = query.data;

  useEffect(() => {
    if (state === 'signed-in') seenSignedIn.current = true;
  }, [state]);

  useEffect(() => {
    if (state !== 'signed-out') return;
    // The address bar is the page asked for (the router's own href may carry more than path, search and hash).
    const next = safeAdminPath(window.location.pathname + window.location.search + window.location.hash);
    void navigate({
      to: '/admin/sign-in',
      search: { next: next ?? undefined, ended: seenSignedIn.current ? true : undefined },
      replace: true,
    });
  }, [state, navigate, location.href]);

  if (state === 'signed-in') return <>{children}</>;

  // A failed check while nothing is known yet: say so, with a way to try again.
  if (query.isError && state === undefined) {
    return (
      <main className="admin-signin">
        <section className="admin-signin-layout">
          <div className="admin-signin-card" role="alert">
            <h2>{t('guard.unreachableTitle')}</h2>
            <p className="admin-signin-lead">{t('guard.unreachableText')}</p>
            <button
              type="button"
              className="admin-signin-submit"
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              {query.isFetching ? t('guard.retrying') : t('guard.retry')}
            </button>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="admin-signin">
      <section className="admin-signin-layout">
        <div className="admin-signin-card" role="status">
          <p className="admin-signin-lead">{t('guard.checking')}</p>
        </div>
      </section>
    </main>
  );
}
