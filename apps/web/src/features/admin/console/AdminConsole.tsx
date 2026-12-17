import './console.css';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Outlet, useLocation, useNavigate } from '@tanstack/react-router';
import { ArrowRight, MapPin } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { getSessionUser, signOut } from '../auth-api';
import { SESSION_KEY } from '../session';
import { ADMIN_SECTIONS } from './sections';

interface TournamentInfo {
  name: string;
  venue?: string;
}

/** Public tournament header data (the registration form reads the same route). Absent or failed: the block is left out. */
async function fetchTournament(): Promise<TournamentInfo | null> {
  try {
    const res = await fetch('/api/tournament', { cache: 'no-store' });
    if (!res.ok) return null;
    const body: unknown = await res.json();
    if (body && typeof body === 'object' && 'name' in body && typeof body.name === 'string' && body.name !== '') {
      const venue = 'venue' in body && typeof body.venue === 'string' && body.venue !== '' ? body.venue : undefined;
      return { name: body.name, venue };
    }
  } catch {
    // The frame works without it.
  }
  return null;
}

/**
 * The console frame (ported from the prototype's `AdminConsole`): header, sidebar (phone: a scrolling
 * navigation row), page heading, and the active section in the Outlet. It renders inside the session guard.
 */
export function AdminConsole() {
  const { t } = useTranslation('admin');
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { pathname } = useLocation();
  const [signOutFailed, setSignOutFailed] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const tournament = useQuery({ queryKey: ['admin', 'tournament'], queryFn: fetchTournament, retry: false, staleTime: 60_000 });
  // Shown only when the session answer gives a name or an email.
  const user = useQuery({ queryKey: ['admin', 'user'], queryFn: getSessionUser, retry: false, gcTime: 0 });

  const active = ADMIN_SECTIONS.find((s) => pathname === s.path || pathname.startsWith(`${s.path}/`));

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
    // Leave first: dropping the guard's session answer while it is still mounted would make it re-check and
    // report an "ended" session for a sign-out the admin chose.
    await navigate({ to: '/admin/sign-in', replace: true });
    queryClient.removeQueries({ queryKey: ['admin'] });
  }

  return (
    <main className="admin-app">
      <header className="admin-header">
        <Link to="/" className="brand" aria-label={t('signIn.homeLabel')}>
          <span className="admin-brand-mark" aria-hidden="true" />
          <span>{t('signIn.brand')}</span>
        </Link>
        <div className="admin-top-context">
          <span className="admin-context-dot" />
          {t('console.context')} <span>/</span> {t('console.role')}
        </div>
        <div className="admin-header-actions">
          {user.data && <span className="admin-user">{user.data}</span>}
          <Link to="/referee" className="admin-referee-link">
            {t('console.refereeLink')} <ArrowRight aria-hidden="true" />
          </Link>
          <button type="button" className="admin-signout" onClick={() => void handleSignOut()} disabled={signingOut}>
            {t('console.signOut')}
          </button>
        </div>
      </header>
      {signOutFailed && (
        <p className="admin-signout-error" role="alert">
          {t('signIn.error.signOut')}
        </p>
      )}

      <div className="admin-frame">
        <aside className="admin-sidebar">
          {tournament.data && (
            <div className="admin-sidebar-event">
              <span className="admin-sidebar-eyebrow">{t('console.currentTournament')}</span>
              <strong>{tournament.data.name}</strong>
              {tournament.data.venue && (
                <span>
                  <MapPin aria-hidden="true" />
                  {tournament.data.venue}
                </span>
              )}
            </div>
          )}
          <nav className="admin-navigation" aria-label={t('console.navLabel')}>
            {ADMIN_SECTIONS.map((section) => {
              const Icon = section.icon;
              const current = section === active;
              return (
                <Link key={section.id} to={section.path} className={current ? 'admin-nav-active' : ''} aria-current={current ? 'page' : undefined}>
                  <Icon aria-hidden="true" />
                  <span>{t(`console.sections.${section.id}.label`)}</span>
                </Link>
              );
            })}
          </nav>
        </aside>

        <div className="admin-main-column">
          <nav className="admin-mobile-nav" aria-label={t('console.navLabel')}>
            {ADMIN_SECTIONS.map((section) => {
              const current = section === active;
              return (
                <Link key={section.id} to={section.path} className={current ? 'admin-nav-active' : ''} aria-current={current ? 'page' : undefined}>
                  {t(`console.sections.${section.id}.label`)}
                </Link>
              );
            })}
          </nav>
          <div className="admin-content">
            {active && (
              <div className="admin-page-heading">
                <div>
                  <div className="admin-eyebrow">{t(`console.sections.${active.id}.eyebrow`)}</div>
                  <h1>{t(`console.sections.${active.id}.title`)}</h1>
                  <p>{t(`console.sections.${active.id}.description`)}</p>
                </div>
              </div>
            )}
            <Outlet />
          </div>
        </div>
      </div>
    </main>
  );
}
