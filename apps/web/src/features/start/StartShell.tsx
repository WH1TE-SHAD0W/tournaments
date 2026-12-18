import '../dashboard/dashboard.css';
import './start.css';
import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { Moon, Sun } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../dashboard/theme';

/**
 * The frame of the platform's own pages (`/`, `/turnaje`): the public site's top bar (brand and theme
 * toggle, from `TournamentDashboard` of the prototype) without a tournament's event strip or tabs.
 */
export function StartShell({ children }: { children: ReactNode }) {
  const { t } = useTranslation('dashboard');
  const { theme, toggle } = useTheme();
  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <Link className="brand" to="/" aria-label={t('brand.home')}>
            <span className="brand-mark" aria-hidden="true"><span /><span /><span /></span>
            <span>{t('brand.name')}<span className="brand-period">{t('brand.period')}</span></span>
          </Link>
          <div className="top-actions">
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
      {children}
    </main>
  );
}
