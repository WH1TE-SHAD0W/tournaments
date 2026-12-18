import { Link } from '@tanstack/react-router';
import { ArrowLeft, ChevronRight, MapPin, Trophy } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDate } from '@/lib/format';
import { StartShell } from './StartShell';
import { tournamentTablesHref, usePublicTournaments } from './public-tournaments';

/**
 * `/turnaje` (DSH-009): every public tournament as a row with its name, venue and date only; a tap
 * opens its public site on the Tables tab. Loaded when opened, not live; with none it says so.
 * Composed from the public site's parts (the event strip, the dashboard panel and the match rows).
 */
export function TournamentListPage() {
  const { t } = useTranslation('start');
  const list = usePublicTournaments();

  return (
    <StartShell>
      <section className="event-strip">
        <div className="event-strip-inner">
          <div>
            <p className="start-eyebrow">{t('list.eyebrow')}</p>
            <h1>{t('list.title')}</h1>
          </div>
          <Link className="outline-action" to="/">
            <ArrowLeft aria-hidden="true" />
            {t('list.back')}
          </Link>
        </div>
      </section>
      <div className="content-wrap">
        <section className="dashboard-panel start-panel" aria-label={t('list.label')} aria-busy={list.isPending}>
          {list.isPending && <p className="start-note">{t('list.loading')}</p>}
          {list.isError && (
            <div className="start-note" role="alert">
              <p>{t('list.error')}</p>
              <button type="button" className="outline-action" onClick={() => void list.refetch()}>{t('list.retry')}</button>
            </div>
          )}
          {list.data && list.data.length === 0 && (
            <div className="start-empty">
              <Trophy aria-hidden="true" />
              <p>{t('list.empty')}</p>
            </div>
          )}
          {list.data && list.data.length > 0 && (
            <ul className="start-list">
              {list.data.map((item) => (
                <li key={item.id}>
                  <a className="start-row" href={tournamentTablesHref(item.id)} aria-label={t('list.open', { name: item.name })}>
                    <span className="start-row-main">
                      <strong>{item.name}</strong>
                      <span className="start-row-meta">
                        <span><MapPin aria-hidden="true" />{item.venue}</span>
                        <time dateTime={item.date}>{formatDate(item.date)}</time>
                      </span>
                    </span>
                    <ChevronRight aria-hidden="true" />
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </StartShell>
  );
}
