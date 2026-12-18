import './console.css';

import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Outlet, useLocation, useNavigate } from '@tanstack/react-router';
import { ArrowRight, MapPin } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api } from '@/lib/api';
import { adminKey, adminRequest } from '../admin-api';
import { fetchSetup, setupKey } from '../../setup/setup-api';
import { getSessionUser, isPlatformAdmin, signOut } from '../auth-api';
import { SectionHelp } from './SectionHelp';
import { ADMIN_SECTIONS } from './sections';

interface TournamentInfo {
  name: string;
  venue?: string;
}

/**
 * Public tournament header data (the same route the registration form reads). A failed or empty answer leaves
 * the block out; the frame works without it.
 */
async function fetchTournament(): Promise<TournamentInfo | null> {
  const res = await api.api.public.tournament.$get();
  const body = await res.json();
  if ('name' in body && body.name !== '') {
    return { name: body.name, venue: body.venue !== '' ? body.venue : undefined };
  }
  return null;
}

/**
 * The console frame (ported from the prototype's `AdminConsole`): header, sidebar (phone: a scrolling
 * navigation row), page heading, and the active section in the Outlet. It renders inside the session guard.
 */
export function AdminConsole() {
  const { t, i18n } = useTranslation('admin');
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { pathname } = useLocation();
  const [signOutFailed, setSignOutFailed] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const tournament = useQuery({ queryKey: adminKey('tournament'), queryFn: () => adminRequest(queryClient, fetchTournament), retry: false, staleTime: 60_000 });
  // #1030: the referee link goes to this tournament's referee site, so it waits for the tournament's id.
  const setup = useQuery({ queryKey: setupKey, queryFn: () => adminRequest(queryClient, fetchSetup), retry: false, staleTime: 60_000 });
  const tournamentId = setup.data?.id;
  // Shown only when the session answer gives a name or an email.
  const user = useQuery({ queryKey: adminKey('user'), queryFn: getSessionUser, retry: false, gcTime: 0 });

  // ADM-010 item 3: the approvals section is listed only for a platform admin.
  const platformAdmin = useQuery({ queryKey: adminKey('platform-admin'), queryFn: isPlatformAdmin, retry: false, staleTime: 60_000 });
  const sections = ADMIN_SECTIONS.filter((s) => !s.platformAdminOnly || platformAdmin.data === true);

  const active = ADMIN_SECTIONS.find((s) => pathname === s.path || pathname.startsWith(`${s.path}/`));

  // After a change of section the focus moves to the new heading (keyboard and screen-reader users); not on first load.
  const heading = useRef<HTMLHeadingElement>(null);
  const shownSection = useRef(active?.id);
  useEffect(() => {
    if (shownSection.current !== active?.id) {
      shownSection.current = active?.id;
      heading.current?.focus();
    }
  }, [active?.id]);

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
    queryClient.removeQueries({ queryKey: adminKey() });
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
          {t('console.context')} <span className="admin-top-sep" aria-hidden="true" /> {t('console.role')}
        </div>
        <div className="admin-header-actions">
          {user.data && <span className="admin-user">{user.data}</span>}
          {tournamentId && (
            <Link to="/t/$tournamentId/referee" params={{ tournamentId }} className="admin-referee-link">
              {t('console.refereeLink')} <ArrowRight aria-hidden="true" />
            </Link>
          )}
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
            {sections.map((section) => {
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
            {sections.map((section) => {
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
                  <div className="admin-title-row">
                    <h1 tabIndex={-1} ref={heading}>
                      {t(`console.sections.${active.id}.title`)}
                    </h1>
                    {/* ADM-014 item 5: a section without a help text shows no button. */}
                    {i18n.exists(`admin:console.sections.${active.id}.help`) && (
                      <SectionHelp
                        key={active.id}
                        label={t('console.help.label', { section: t(`console.sections.${active.id}.title`) })}
                        text={t(`console.sections.${active.id}.help`)}
                      />
                    )}
                  </div>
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
