import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import type { PinRole } from '@/lib/pin-session-marker';
import { HeaderMenu } from './HeaderMenu';
import { useHeaderSignOut, type PageSteps } from './use-header-sign-out';

const LINKS = [
  { key: 'buffet', to: '/t/$tournamentId/buffet' },
  { key: 'referee', to: '/t/$tournamentId/referee' },
  { key: 'admin', to: '/t/$tournamentId/admin' },
] as const;

type SignInLinksProps = { tournamentId: string; held?: PinRole | null } & PageSteps;

/**
 * The tournament header's links (DSH-012): "Turnaje" and "Návod", then the sign-ins "Bufet", "Rozhodca" and "Admin",
 * quieter than the main tabs, shown to everyone and also while a session exists. The sign-ins are links only: each page
 * asks for its own PIN or password (DSH-012 item 4). On a narrow screen they fold into one menu (`HeaderMenu`).
 * After them comes one sign-out per session this browser holds here, named by its role only (DSH-015).
 */
export function SignInLinks(props: SignInLinksProps) {
  return props.tournamentId ? <TournamentLinks {...props} /> : null;
}

function TournamentLinks({ tournamentId, held = null, ...page }: SignInLinksProps) {
  const { t } = useTranslation('common');
  const { roles, signOut, pending, failed, discarded, clearFailure } = useHeaderSignOut(tournamentId, held, page);
  const signOuts = roles.map((role) => (
    <button key={role} type="button" className="sign-in-link" aria-disabled={pending} onClick={() => void signOut(role)}>
      {t(`header.signOutAs.${role}`)}
    </button>
  ));
  return (
    <div
      className="sign-in-root"
      onToggle={(event) => {
        // A menu that opens would cover the message, and the visitor is about to try again.
        if (event.target instanceof HTMLDetailsElement && event.target.open) clearFailure();
      }}
    >
      <HeaderMenu signOuts={signOuts.length > 0 ? signOuts : undefined}>
        <Link className="sign-in-link" to="/turnaje">{t('header.tournaments')}</Link>
        <Link className="sign-in-link" to="/navod">{t('header.guide')}</Link>
        {LINKS.map(({ key, to }) => (
          <Link key={key} className="sign-in-link" to={to} params={{ tournamentId }} data-sign-in={key}>
            {t(`signIn.${key}`)}
          </Link>
        ))}
      </HeaderMenu>
      {failed && <p className="sign-out-error" role="alert">{t('header.signOutFailed')}</p>}
      {discarded && <p className="sign-out-error" role="alert">{t('header.signOutDiscarded')}</p>}
    </div>
  );
}
