import './sign-in-links.css';
import { useRef } from 'react';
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
 * PIN or password (DSH-012 item 4). Composed (ADR 0015) as small muted text links in the size and colour of the header's
 * secondary text, with a dropdown panel in the theme's surface and border variables (`sign-in-links.css`); no new
 * colours. The menu closes when an entry is picked or on Escape.
 */
export function SignInLinks({ tournamentId }: { tournamentId: string }) {
  const { t } = useTranslation('common');
  const menu = useRef<HTMLDetailsElement>(null);
  if (!tournamentId) return null;
  const close = () => {
    if (menu.current) menu.current.open = false;
  };
  const links = LINKS.map(({ key, to }) => (
    <Link key={key} className="sign-in-link" to={to} params={{ tournamentId }} data-sign-in={key} onClick={close}>
      {t(`signIn.${key}`)}
    </Link>
  ));
  return (
    <>
      <nav className="sign-in-links sign-in-links-wide" aria-label={t('signIn.label')}>
        {links}
      </nav>
      <details
        ref={menu}
        className="sign-in-menu"
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || !menu.current?.open) return;
          close();
          menu.current.querySelector('summary')?.focus();
        }}
      >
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
