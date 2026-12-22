import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { HeaderMenu } from './HeaderMenu';

const LINKS = [
  { key: 'buffet', to: '/t/$tournamentId/buffet' },
  { key: 'referee', to: '/t/$tournamentId/referee' },
  { key: 'admin', to: '/t/$tournamentId/admin' },
] as const;

/**
 * The tournament header's links (DSH-012): "Turnaje" and "Návod", then the sign-ins "Bufet", "Rozhodca" and "Admin",
 * quieter than the main tabs, shown to everyone and also while a session exists. The sign-ins are links only: each page
 * asks for its own PIN or password (DSH-012 item 4). On a narrow screen they fold into one menu (`HeaderMenu`).
 */
export function SignInLinks({ tournamentId }: { tournamentId: string }) {
  const { t } = useTranslation('common');
  if (!tournamentId) return null;
  return (
    <HeaderMenu>
      <Link className="sign-in-link" to="/turnaje">{t('header.tournaments')}</Link>
      <Link className="sign-in-link" to="/navod">{t('header.guide')}</Link>
      {LINKS.map(({ key, to }) => (
        <Link key={key} className="sign-in-link" to={to} params={{ tournamentId }} data-sign-in={key}>
          {t(`signIn.${key}`)}
        </Link>
      ))}
    </HeaderMenu>
  );
}
