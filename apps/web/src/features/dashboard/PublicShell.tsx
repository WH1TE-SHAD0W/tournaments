import './dashboard.css';
import { Link, Outlet } from '@tanstack/react-router';
import { Expand, MapPin, Moon, Sun } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDate } from '@/lib/format';
import { ConnectionBadge } from './ConnectionBadge';
import { useTheme } from './theme';
import { useTournamentId } from '@/lib/tournament-path';
import { eventDateLabel, useTournament } from './useTournament';
import { SignInLinks } from '../tournament-site/SignInLinks';

const TABS = [
  { to: '/t/$tournamentId/tables', key: 'tables' },
  { to: '/t/$tournamentId/matches', key: 'matches' },
  { to: '/t/$tournamentId/groups', key: 'groups' },
  { to: '/t/$tournamentId/playoffs', key: 'playoffs' },
  { to: '/t/$tournamentId/player-view', key: 'player' },
] as const;

/**
 * The public site (DSH-001): header, event strip and the five tabs, one route each so the back button
 * works. Ported from `TournamentDashboard` of the prototype; no login. Full names and no age or sex
 * appear in the tabs (PRV-001).
 */
export function PublicShell() {
  const { t } = useTranslation('dashboard');
  const { theme, toggle } = useTheme();
  const tournament = useTournament();
  const tournamentId = useTournamentId();
  const info = tournament.data;

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <Link className="brand" to="/t/$tournamentId/tables" params={{ tournamentId }} aria-label={t('brand.home')}>
            <span className="brand-mark" aria-hidden="true"><span /><span /><span /></span>
            <span>{t('brand.name')}<span className="brand-period">{t('brand.period')}</span></span>
          </Link>
          <nav className="main-nav" aria-label={t('nav.label')}>
            <Link className="nav-active" to="/t/$tournamentId/tables" params={{ tournamentId }}>{t('nav.live')}</Link>
            <Link to="/t/$tournamentId/register" params={{ tournamentId }}>{t('nav.register')}</Link>
          </nav>
          <div className="top-actions">
            <SignInLinks tournamentId={tournamentId} />
            {info && (
              <span className="event-date">
                <span className="live-pulse" aria-hidden="true" />
                {t('header.live')} <span aria-hidden="true">{t('header.separator')}</span> {eventDateLabel(info.date)}
              </span>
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
        <div className="dashboard-panel">
          <nav className="tabs-row" aria-label={t('tabs.label')}>
            {TABS.map((tab) => (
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
      </div>
    </main>
  );
}
