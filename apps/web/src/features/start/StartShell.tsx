import '../dashboard/dashboard.css';
import './start.css';
import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { Moon, Sun } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../dashboard/theme';
import { BrandLogo } from '@/components/BrandLogo';

/**
 * The frame of the platform's own pages (`/`, `/turnaje`): the public site's top bar (brand and theme
 * toggle, from `TournamentDashboard` of the prototype) without a tournament's event strip or tabs. With
 * `fill`, the shell is exactly the viewport and its content fills what the top bar leaves (`/`, DSH-013).
 */
export function StartShell({ children, fill = false }: { children: ReactNode; fill?: boolean }) {
  const { t } = useTranslation('dashboard');
  const { theme, toggle } = useTheme();
  return (
    <main className={fill ? 'app-shell app-shell-fill' : 'app-shell'}>
      <header className="topbar">
        <div className="topbar-inner">
          <Link className="brand" to="/" aria-label={t('brand.home')}>
            <BrandLogo className="brand-mark" />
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
