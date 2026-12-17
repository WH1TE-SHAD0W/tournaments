import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

/** A tab that is not built yet: a plain state composed from the prototype's panel and empty-state parts. */
export function ComingSoon({ icon, tab }: { icon: ReactNode; tab: 'tables' | 'matches' | 'groups' | 'playoffs' | 'player' }) {
  const { t } = useTranslation('dashboard');
  return (
    <section className="coming-soon" aria-labelledby="coming-soon-title" data-tab={tab}>
      <span className="coming-soon-icon" aria-hidden="true">{icon}</span>
      <span className="eyebrow">{t(`tabs.${tab}`).toUpperCase()}</span>
      <h2 id="coming-soon-title">{t('comingSoon.title')}</h2>
      <p>{t('comingSoon.text')}</p>
    </section>
  );
}
