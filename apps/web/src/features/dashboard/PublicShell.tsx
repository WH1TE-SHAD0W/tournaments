import './dashboard.css';
import { useEffect, useRef } from 'react';
import { Link, Outlet, useChildMatches, useLocation } from '@tanstack/react-router';
import { Expand, MapPin, Moon, Sun, UserPlus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDate } from '@/lib/format';
import { ConnectionBadge } from './ConnectionBadge';
import { ProgressWidget } from './ProgressWidget';
import { useTheme } from './theme';
import { useTournamentId } from '@/lib/tournament-path';
import { eventDateLabel, useTournament } from './useTournament';
import { SignInLinks } from '../tournament-site/SignInLinks';
import { SponsorsCard } from '../sponsors/SponsorsCard';
import { useSignedIn } from '../tournament-site/use-signed-in';
import { BrandLogo } from '@/components/BrandLogo';

const TABS = [
  { to: '/t/$tournamentId/tables', key: 'tables' },
  { to: '/t/$tournamentId/matches', key: 'matches' },
  { to: '/t/$tournamentId/groups', key: 'groups' },
  { to: '/t/$tournamentId/playoffs', key: 'playoffs' },
  { to: '/t/$tournamentId/player-view', key: 'player' },
] as const;

/** DSH-017, DSH-001 item 1: once a division is completed, right after Play-off. */
const WINNERS_TAB = { to: '/t/$tournamentId/winners', key: 'winners' } as const;

/** SPN-012, DSH-001 item 8: the one more tab while support is on; always the last. */
const SUPPORT_TAB = { to: '/t/$tournamentId/support', key: 'support' } as const;

/**
 * The public site (DSH-001): header, event strip and the tabs, one route each so the back button
 * works. Ported from `TournamentDashboard` of the prototype; no login. Full names and no age or sex
 * appear in the tabs (PRV-001).
 */
export function PublicShell() {
  const { t } = useTranslation('dashboard');
  const { theme, toggle } = useTheme();
  const tournament = useTournament();
  const tournamentId = useTournamentId();
  const info = tournament.data;
  // SPN-007 items 1 and 5: every tab but the player's own view (and the support page, SPN-012) ends with the sponsors card. The tab on screen decides,
  // not the address, which already names the next page while that one still loads.
  const sponsors = useChildMatches({ select: (tabs) => tabs.some((tab) => !tab.routeId.endsWith('/player-view') && !tab.routeId.endsWith('/support')) });
  // DSH-012 items 6-8 (#1226): open -> the register button in place of the live badge; closed -> the badge and a quiet
  // note; signed in (or not known yet) -> the badge only, nothing about registration.
  const signedIn = useSignedIn(tournamentId);
  const registration = info && signedIn === false ? (info.registrationOpen ? 'open' : 'closed') : 'none';
  const tabs: Array<(typeof TABS)[number] | typeof WINNERS_TAB | typeof SUPPORT_TAB> = [...TABS];
  if (info?.anyCompleted) tabs.splice(tabs.findIndex((tab) => tab.key === 'playoffs') + 1, 0, WINNERS_TAB);
  if (info?.support) tabs.push(SUPPORT_TAB);
  // DSH-017: when the tabs do not fit a phone the row scrolls; the current tab is kept in view. Only the row moves.
  const tabsRow = useRef<HTMLElement>(null);
  const path = useLocation({ select: (location) => location.pathname });
  useEffect(() => {
    const row = tabsRow.current;
    const current = row?.querySelector('[aria-current="page"]');
    if (!row || !current) return;
    const view = row.getBoundingClientRect();
    const tab = current.getBoundingClientRect();
    if (tab.left < view.left) row.scrollLeft -= view.left - tab.left;
    else if (tab.right > view.right) row.scrollLeft += tab.right - view.right;
  }, [path, tabs.length]);

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <Link className="brand" to="/" aria-label={t('brand.home')}>
            <BrandLogo className="brand-mark" />
            <span>{t('brand.name')}<span className="brand-period">{t('brand.period')}</span></span>
          </Link>
          <nav className="main-nav" aria-label={t('nav.label')}>
            <Link className="nav-active" to="/t/$tournamentId/tables" params={{ tournamentId }}>{t('nav.live')}</Link>
            <Link to="/t/$tournamentId/register" params={{ tournamentId }}>{t('nav.register')}</Link>
          </nav>
          <div className="top-actions">
            <SignInLinks tournamentId={tournamentId} />
            {registration === 'open' ? (
              <Link
                className="header-register inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-lg bg-primary px-4 text-sm font-bold text-primary-foreground transition-colors hover:bg-primary/90"
                to="/t/$tournamentId/register"
                params={{ tournamentId }}
                data-header-register=""
              >
                <UserPlus aria-hidden="true" className="h-4 w-4" />
                {t('header.register')}
              </Link>
            ) : (
              info && (
                <span className="event-date-block">
                  <span className="event-date">
                    <span className="live-pulse" aria-hidden="true" />
                    <span className="event-date-text">{t('header.live')} <span aria-hidden="true">{t('header.separator')}</span> {eventDateLabel(info.date)}</span>
                  </span>
                  {registration === 'closed' && <span className="header-registration-closed">{t('header.registrationClosed')}</span>}
                </span>
              )
            )}
            <button
              type="button"
              className="icon-button theme-button"
              aria-label={theme === 'light' ? t('theme.toDark') : t('theme.toLight')}
              onClick={toggle}
            >
              {theme === 'light' ? <Moon /> : <Sun />}
            </button>
          </div>
        </div>
      </header>

      <section className="event-strip">
        <div className="event-strip-inner">
          <div>
            <div className="event-title-row">
              <h1 aria-busy={tournament.isPending}>{info?.name ?? ''}</h1>
            </div>
            {tournament.isError && <p className="event-error" role="alert">{t('header.tournamentError')}</p>}
          </div>
          <div className="event-meta">
            {info?.venue && (
              <span><MapPin aria-hidden="true" />{info.venue}</span>
            )}
            {info?.date && <span>{formatDate(info.date)}</span>}
            <ConnectionBadge />
          </div>
          <Link className="outline-action" to="/t/$tournamentId/tv" params={{ tournamentId }}>
            <Expand aria-hidden="true" />
            {t('header.tv')}
          </Link>
        </div>
      </section>

      <div className="content-wrap">
        <ProgressWidget />
        <div className="dashboard-panel">
          <nav className="tabs-row" aria-label={t('tabs.label')} ref={tabsRow}>
            {tabs.map((tab) => (
              <Link
                key={tab.to}
                to={tab.to}
                params={{ tournamentId }}
                className="tab-button"
                activeProps={{ className: 'tab-button tab-active', 'aria-current': 'page' }}
              >
                {t(`tabs.${tab.key}`)}
              </Link>
            ))}
          </nav>
          <Outlet />
        </div>
        {sponsors && <SponsorsCard />}
      </div>
    </main>
  );
}
