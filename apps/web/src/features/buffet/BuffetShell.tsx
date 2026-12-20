import '@/styles/player-page.css';
import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ArrowLeft } from 'lucide-react';
import { SignInLinks } from '../tournament-site/SignInLinks';
import { BrandLogo } from '@/components/BrandLogo';

/** The buffet page's frame (PLT-014 item 1): the player pages' header with the brand, sign-in links and the back link. */
export function BuffetShell({ tournamentId, children }: { tournamentId: string; children: ReactNode }) {
  const { t } = useTranslation('common');
  return (
    <main className="player-flow-shell profile-shell min-h-screen">
      <header className="player-flow-header">
        <Link className="brand" to="/t/$tournamentId/tables" params={{ tournamentId }} aria-label={t('buffet.brandHome')}>
          <BrandLogo className="brand-mark" />
          <span>{t('buffet.brandName')}<span className="brand-period">{t('buffet.brandPeriod')}</span></span>
        </Link>
        <div className="ml-auto flex items-center gap-2">
          <SignInLinks tournamentId={tournamentId} />
          <Link className="register-back-link" to="/t/$tournamentId/tables" params={{ tournamentId }}>
            <ArrowLeft aria-hidden="true" /> {t('buffet.back')}
          </Link>
        </div>
      </header>
      <div className="player-profile-content">{children}</div>
    </main>
  );
}
