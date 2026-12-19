import '@/styles/player-page.css';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, UtensilsCrossed } from 'lucide-react';
import { SignInLinks } from '../tournament-site/SignInLinks';

/**
 * `/t/<id>/buffet` before the buffet sign-in exists (PLT-014 item 1): the player pages' frame (header, brand, back
 * link, sign-in links) with one panel that says the page is being prepared. It reads and shows no data.
 */
export function BuffetPlaceholder({ tournamentId }: { tournamentId: string }) {
  const { t } = useTranslation('common');
  return (
    <main className="player-flow-shell profile-shell min-h-screen">
      <header className="player-flow-header">
        <Link className="brand" to="/t/$tournamentId/tables" params={{ tournamentId }} aria-label={t('buffet.brandHome')}>
          <span className="brand-mark" aria-hidden="true"><span /><span /><span /></span>
          <span>{t('buffet.brandName')}<span className="brand-period">{t('buffet.brandPeriod')}</span></span>
        </Link>
        <div className="ml-auto flex items-center gap-2">
          <SignInLinks tournamentId={tournamentId} />
          <Link className="register-back-link" to="/t/$tournamentId/tables" params={{ tournamentId }}>
            <ArrowLeft aria-hidden="true" /> {t('buffet.back')}
          </Link>
        </div>
      </header>
      <div className="player-profile-content">
        <section aria-labelledby="buffet-heading" className="player-profile-panel">
          <div className="profile-panel-head">
            <div className="min-w-0">
              <span className="registration-step">{t('buffet.eyebrow')}</span>
              <h1 id="buffet-heading" className="break-words">{t('buffet.title')}</h1>
            </div>
            <span className="rounded-lg bg-muted p-2 text-muted-foreground" aria-hidden="true">
              <UtensilsCrossed className="h-5 w-5" />
            </span>
          </div>
          <p className="text-sm text-muted-foreground">{t('buffet.preparing')}</p>
        </section>
      </div>
    </main>
  );
}
