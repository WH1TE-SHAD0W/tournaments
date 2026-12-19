import './sign-in-links.css';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ChevronDown, LogIn } from 'lucide-react';

const LINKS = [
  { key: 'buffet', to: '/t/$tournamentId/buffet' },
  { key: 'referee', to: '/t/$tournamentId/referee' },
  { key: 'admin', to: '/t/$tournamentId/admin' },
] as const;

/**
 * The header's sign-in links of one tournament (DSH-012): "Bufet", "Rozhodca" and "Admin", quieter than the main
 * tabs, shown to everyone and also while a session exists. Below 621 px they fold into one "Prihlásenie" menu (a
 * native disclosure, so it works with keyboard and screen readers). They are links only: each page asks for its own
 * PIN or password (DSH-012 item 4). Composed from the header's `outline-action` and `main-nav` parts (ADR 0015).
 */
export function SignInLinks({ tournamentId }: { tournamentId: string }) {
  const { t } = useTranslation('common');
  if (!tournamentId) return null;
  const links = LINKS.map(({ key, to }) => (
    <Link key={key} className="sign-in-link" to={to} params={{ tournamentId }} data-sign-in={key}>
      {t(`signIn.${key}`)}
    </Link>
  ));
  return (
    <>
      <nav className="sign-in-links sign-in-links-wide" aria-label={t('signIn.label')}>
        {links}
      </nav>
      <details className="sign-in-menu">
        {/* Icon-only on a narrow phone header; the name stays for screen readers (and shows from 400 px). */}
        <summary className="sign-in-link sign-in-summary" aria-label={t('signIn.menu')}>
          <LogIn aria-hidden="true" />
          <span className="sign-in-summary-text">{t('signIn.menu')}</span>
          <ChevronDown aria-hidden="true" className="sign-in-chevron" />
        </summary>
        <nav className="sign-in-menu-list" aria-label={t('signIn.label')}>
          {links}
        </nav>
      </details>
    </>
  );
}
