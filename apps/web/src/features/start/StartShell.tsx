import '../dashboard/dashboard.css';
import './start.css';
import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { Moon, Sun } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../dashboard/theme';
import { organiserSessionOptions, useOrganiserSignOut } from '../admin/organiser-session';
import { HeaderMenu } from '../tournament-site/HeaderMenu';
import { BrandLogo } from '@/components/BrandLogo';

/**
 * The frame of the platform's own pages (`/`, `/turnaje`, `/navod`, the not-found screen): the public site's top bar
 * (brand and theme toggle, from `TournamentDashboard` of the prototype) without a tournament's event strip or tabs.
 * Its header links to the list, the manual and the organiser's sign-in, or the console and a sign-out while an
 * organiser is signed in (DSH-014). There is no referee or buffet entry: they pick a tournament first (item 4). With
 * `fill`, the shell is exactly the viewport and its content fills what the top bar leaves (`/`, DSH-013).
 */
export function StartShell({ children, fill = false }: { children: ReactNode; fill?: boolean }) {
  const { t } = useTranslation('dashboard');
  const { t: tc } = useTranslation('common');
  const { theme, toggle } = useTheme();
  // Until the check answers, and when it fails, the header reads as signed out (DSH-014 item 3).
  const organiser = useQuery(organiserSessionOptions()).data === true;
  const organiserSignOut = useOrganiserSignOut();
  return (
    <main className={fill ? 'app-shell app-shell-fill' : 'app-shell'}>
      <header className="topbar">
        <div className="topbar-inner">
          <Link className="brand" to="/" aria-label={t('brand.home')}>
            <BrandLogo className="brand-mark" />
            <span>{t('brand.name')}<span className="brand-period">{t('brand.period')}</span></span>
          </Link>
          <div className="top-actions">
            <HeaderMenu>
              <Link className="sign-in-link" to="/turnaje" activeOptions={{ exact: true }}>{tc('header.tournaments')}</Link>
              <Link className="sign-in-link" to="/navod" activeOptions={{ exact: true }}>{tc('header.guide')}</Link>
              <Link className="sign-in-link" to={organiser ? '/admin' : '/admin/sign-in'}>
                {organiser ? tc('header.console') : tc('header.organisers')}
              </Link>
              {/* aria-disabled, not disabled, so the button keeps the focus while the sign-out runs. */}
              {organiser && (
                <button
                  type="button"
                  className="sign-in-link"
                  onClick={(event) => organiserSignOut.signOut(event.currentTarget)}
                  aria-disabled={organiserSignOut.pending}
                >
                  {tc('header.signOut')}
                </button>
              )}
            </HeaderMenu>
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
      {organiserSignOut.failed && <p className="header-error" role="alert">{tc('header.signOutFailed')}</p>}
      {children}
    </main>
  );
}
