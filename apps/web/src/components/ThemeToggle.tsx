import './theme-toggle.css';
import type { ComponentProps } from 'react';
import { Moon, Sun } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/lib/theme';

/** The light/dark button of every screen's header (PLT-012 item 5), ported from the prototype's public top bar. */
export function ThemeToggle({ className = '', ...props }: Omit<ComponentProps<'button'>, 'children' | 'onClick' | 'type'>) {
  const { t } = useTranslation('dashboard');
  const { theme, toggle } = useTheme();
  return (
    <button
      {...props}
      type="button"
      className={`theme-button ${className}`.trim()}
      aria-label={theme === 'light' ? t('theme.toDark') : t('theme.toLight')}
      onClick={toggle}
    >
      {theme === 'light' ? <Moon aria-hidden="true" /> : <Sun aria-hidden="true" />}
    </button>
  );
}
