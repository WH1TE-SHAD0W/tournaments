import { Link } from '@tanstack/react-router';
import { SearchX } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { StartShell } from '../start/StartShell';

/**
 * The not-found screen (DSH-010, ADM-013 item 4): an unknown or deleted tournament, an address that is no page,
 * and the old addresses without a tournament (`/tables`, `/tv`, `/register`, `/player`, `/referee`). It says
 * nothing about why and names no tournament; it links to `/turnaje` (item 3). Composed from the platform pages'
 * frame and the tournament list's empty state (`StartShell`, `event-strip`, `start-empty`).
 */
export function NotFoundScreen() {
  const { t } = useTranslation('start');
  return (
    <StartShell>
      <section className="event-strip">
        <div className="event-strip-inner">
          <div>
            <p className="start-eyebrow">{t('notFound.eyebrow')}</p>
            <h1>{t('notFound.title')}</h1>
          </div>
        </div>
      </section>
      <div className="content-wrap">
        <section className="dashboard-panel start-panel" aria-labelledby="not-found-text">
          <div className="start-empty">
            <SearchX aria-hidden="true" />
            <p id="not-found-text">{t('notFound.text')}</p>
            <Link className="outline-action" to="/turnaje">
              {t('notFound.list')}
            </Link>
          </div>
        </section>
      </div>
    </StartShell>
  );
}
