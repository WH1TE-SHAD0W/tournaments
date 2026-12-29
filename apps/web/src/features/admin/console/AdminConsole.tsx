import './console.css';

import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Outlet, useLocation, useNavigate } from '@tanstack/react-router';
import { ArrowLeft, ExternalLink, MapPin } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { RpcError } from '@/lib/rpc';
import { fetchSetup, setupKey } from '@/features/setup/setup-api';
import { HeaderMenu } from '@/features/tournament-site/HeaderMenu';
import '@/features/tournaments/tournaments.css';
import type { TournamentState } from '@/features/tournaments/tournaments-api';
import { adminKey, adminRequest } from '../admin-api';
import { getSessionUser, isPlatformAdmin, signOut } from '../auth-api';
import { setOrganiserSession } from '../organiser-session';
import { SectionHelp } from './SectionHelp';
import { PLATFORM_SECTIONS, TOURNAMENT_SECTIONS, type AdminSectionId, type TournamentSectionId } from './sections';
import { BrandLogo } from '@/components/BrandLogo';
import { ThemeToggle } from '@/components/ThemeToggle';

/** The chosen tournament's id and section, read from the address (ADM-011 item 8). */
function chosenFrom(pathname: string): { tournamentId: string; section?: TournamentSectionId } | null {
  const match = /^\/admin\/t\/([^/]+)(?:\/([^/]+))?/.exec(pathname);
  if (!match) return null;
  const section = TOURNAMENT_SECTIONS.find((s) => s.id === match[2])?.id;
  return { tournamentId: decodeURIComponent(match[1]), section };
}

/** The console's own section shown at `pathname` (the list or the approvals), if any. */
function platformSectionAt(pathname: string): AdminSectionId | undefined {
  const path = pathname.replace(/\/+$/, '') || '/';
  return PLATFORM_SECTIONS.find((s) => s.path === path)?.id;
}

/**
 * The console frame (ported from the prototype's `AdminConsole`): header, sidebar (phone: a scrolling
 * navigation row), page heading, and the active section in the Outlet. It renders inside the session guard.
 */
export function AdminConsole() {
  const { t, i18n } = useTranslation('admin');
  const { t: tt } = useTranslation('tournaments');
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { pathname } = useLocation();
  const [signOutFailed, setSignOutFailed] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const chosen = chosenFrom(pathname);
  // The chosen tournament as the setup route reads it (sent to `/api/admin/t/<id>/tournament`, lib/console-scope.ts):
  // the frame names it on every screen (ADM-011 item 3). Another owner's or an unknown id answers 404 (item 4).
  const tournament = useQuery({
    queryKey: setupKey,
    queryFn: () => adminRequest(queryClient, fetchSetup),
    enabled: chosen !== null,
    retry: false,
  });
  // An unknown tournament is 404; another organiser's is 403 (owner's answer, 2026-12-18). Both show the same screen,
  // whose copy already says the account may have no access to it.
  const notFound =
    chosen !== null && tournament.error instanceof RpcError && (tournament.error.status === 404 || tournament.error.status === 403);
  // Shown only when the session answer gives a name or an email.
  const user = useQuery({ queryKey: adminKey('user'), queryFn: getSessionUser, retry: false, gcTime: 0 });

  // ADM-010 item 3: the approvals section is listed only for a platform admin.
  const platformAdmin = useQuery({ queryKey: adminKey('platform-admin'), queryFn: isPlatformAdmin, retry: false, staleTime: 60_000 });
  const platformSections = PLATFORM_SECTIONS.filter((s) => !s.platformAdminOnly || platformAdmin.data === true);

  const links = chosen
    ? TOURNAMENT_SECTIONS.map((s) => ({
        id: s.id as AdminSectionId,
        icon: s.icon,
        link: { to: `/admin/t/$tournamentId/${s.id}` as const, params: { tournamentId: chosen.tournamentId } },
      }))
    : platformSections.map((s) => ({ id: s.id as AdminSectionId, icon: s.icon, link: { to: s.path, params: {} } }));
  // The heading names the section; the create form and the confirmation screens give their own (no section).
  const activeId: AdminSectionId | undefined = chosen ? chosen.section : platformSectionAt(pathname);
  const active = activeId === undefined ? undefined : { id: activeId };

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
    setOrganiserSession(queryClient, false);
  }

  return (
    <main className="admin-app">
      <header className="admin-header">
        <Link to="/" className="brand" aria-label={t('signIn.homeLabel')}>
          <BrandLogo className="admin-brand-mark" />
          <span>{t('signIn.brand')}</span>
        </Link>
        <div className="admin-top-context">
          <span className="admin-context-dot" />
          {t('console.context')} <span className="admin-top-sep" aria-hidden="true" /> {t('console.role')}
        </div>
        {/* ADM-020: the links stand in the header; below 1200 px they fold into the tournament header's "Menu", with
            the sign-out last in it. TV mode opens in a new tab: it goes on the projector while the console stays. */}
        <div className="admin-header-actions">
          <HeaderMenu
            label={t('console.links.label')}
            menuOnly={
              <button type="button" className="sign-in-link" onClick={() => void handleSignOut()} aria-disabled={signingOut}>
                {t('console.signOut')}
              </button>
            }
          >
            {chosen && !notFound && (
              <>
                <Link to="/t/$tournamentId/tables" params={{ tournamentId: chosen.tournamentId }} className="sign-in-link">{t('console.links.public')}</Link>
                <Link to="/t/$tournamentId/tv" params={{ tournamentId: chosen.tournamentId }} className="sign-in-link" target="_blank" rel="noopener">
                  {t('console.links.tv')} <ExternalLink aria-hidden="true" />
                  <span className="sr-only">{t('console.links.newTab')}</span>
                </Link>
                <Link to="/t/$tournamentId/buffet" params={{ tournamentId: chosen.tournamentId }} className="sign-in-link">{t('console.links.buffet')}</Link>
                {/* #1030: the chosen tournament's referee site. */}
                <Link to="/t/$tournamentId/referee" params={{ tournamentId: chosen.tournamentId }} className="sign-in-link">{t('console.refereeLink')}</Link>
              </>
            )}
            <Link to="/navod" className="sign-in-link">{t('console.links.guide')}</Link>
          </HeaderMenu>
          {user.data && <span className="admin-user">{user.data}</span>}
          <button type="button" className="admin-signout" onClick={() => void handleSignOut()} disabled={signingOut}>
            {t('console.signOut')}
          </button>
          <ThemeToggle />
        </div>
      </header>
      {signOutFailed && (
        <p className="admin-signout-error" role="alert">
          {t('signIn.error.signOut')}
        </p>
      )}
      <div className="admin-frame">
        <aside className="admin-sidebar">
          {chosen && (
            <Link to="/admin" className="admin-sidebar-back">
              <ArrowLeft aria-hidden="true" />
              {tt('frame.backToList')}
            </Link>
          )}
          {chosen && tournament.data && (
            <div className="admin-sidebar-event">
              <span className="admin-sidebar-eyebrow">{t('console.currentTournament')}</span>
              <strong>{tournament.data.name}</strong>
              <span>{tt('frame.status', { status: tt(`status.${tournament.data.status as TournamentState}`) })}</span>
              {tournament.data.venue && (
                <span>
                  <MapPin aria-hidden="true" />
                  {tournament.data.venue}
                </span>
              )}
            </div>
          )}
          <nav className="admin-navigation" aria-label={t('console.navLabel')}>
            {links.map((section) => {
              const Icon = section.icon;
              const current = section.id === active?.id;
              return (
                <Link key={section.id} {...section.link} className={current ? 'admin-nav-active' : ''} aria-current={current ? 'page' : undefined}>
                  <Icon aria-hidden="true" />
                  <span>{t(`console.sections.${section.id}.label`)}</span>
                </Link>
              );
            })}
          </nav>
        </aside>

        <div className="admin-main-column">
          <nav className="admin-mobile-nav" aria-label={t('console.navLabel')}>
            {links.map((section) => {
              const current = section.id === active?.id;
              return (
                <Link key={section.id} {...section.link} className={current ? 'admin-nav-active' : ''} aria-current={current ? 'page' : undefined}>
                  {t(`console.sections.${section.id}.label`)}
                </Link>
              );
            })}
          </nav>
          {chosen && (
            <div className="tournaments-frame-bar">
              <strong>{tournament.data?.name ?? ''}</strong>
              <Link to="/admin">{tt('frame.backToList')}</Link>
            </div>
          )}
          <div className="admin-content">
            {notFound && (
              <section className="admin-panel tournaments-confirm" aria-labelledby="tournament-not-found">
                <h1 id="tournament-not-found">{tt('frame.notFound.title')}</h1>
                <p>{tt('frame.notFound.detail')}</p>
                <div className="tournaments-actions">
                  <Link className="admin-primary-button" to="/admin">
                    {tt('frame.backToList')}
                  </Link>
                </div>
              </section>
            )}
            {!notFound && active && (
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
            {!notFound && <Outlet />}
          </div>
        </div>
      </div>
    </main>
  );
}
