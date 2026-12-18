import '../players/players.css';
import './tournaments.css';

import { useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ListChecks, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { adminKey, adminRequest } from '../admin/admin-api';
import { isPlatformAdmin } from '../admin/auth-api';
import { EmptyState } from '../admin/shared';
import { formatSlovakDate } from '../setup/setup-model';
import { TOURNAMENTS_KEY, actionsFor, fetchConsoleTournaments, type TournamentAction } from './tournaments-api';

/** The confirmation screen of each action (ADM-012 item 3). */
const ACTION_PATH = {
  archive: '/admin/t/$tournamentId/archive',
  unarchive: '/admin/t/$tournamentId/unarchive',
  delete: '/admin/t/$tournamentId/delete',
} as const satisfies Record<TournamentAction, string>;

/**
 * The console's tournament list after sign-in (ADM-011 items 1 and 6, ADM-010 item 1): name, date, venue and state of
 * each tournament the account may manage, newest first as the server sorts them; a platform admin also sees each
 * owner's email. Each row opens the tournament's console (`/admin/t/<id>/setup`) and offers the actions its state
 * allows (ADM-012), each behind its confirmation screen. Composed from the approvals list (ADR 0015).
 */
export function TournamentsScreen({ done }: { done?: TournamentAction }) {
  const { t } = useTranslation('tournaments');
  const queryClient = useQueryClient();
  const status = useRef<HTMLParagraphElement>(null);

  const list = useQuery({ queryKey: TOURNAMENTS_KEY, queryFn: () => adminRequest(queryClient, fetchConsoleTournaments), retry: false });
  const platformAdmin = useQuery({ queryKey: adminKey('platform-admin'), queryFn: isPlatformAdmin, retry: false, staleTime: 60_000 });

  // After an action the row may be gone: the line that says what happened takes the focus.
  useEffect(() => {
    if (done) status.current?.focus();
  }, [done]);

  const body = (() => {
    if (list.isPending) {
      return (
        <p className="admin-review-quiet" role="status">
          {t('list.loading')}
        </p>
      );
    }
    if (list.isError) {
      return (
        <div className="admin-review-quiet" role="alert">
          <p>{t('list.loadFailed')}</p>
          <button type="button" className="admin-secondary-button" onClick={() => void list.refetch()} disabled={list.isFetching}>
            {t('list.retry')}
          </button>
        </div>
      );
    }
    if (list.data.length === 0) {
      return <EmptyState icon={<ListChecks aria-hidden="true" />} title={t('list.empty.title')} detail={t('list.empty.detail')} />;
    }
    return (
      <ol className="admin-review-list" aria-label={t('list.label')}>
        {list.data.map((tournament) => (
          <li key={tournament.id} className="admin-review-item tournaments-item" data-tournament-id={tournament.id}>
            <div className="admin-review-person">
              <strong className="tournaments-name">{tournament.name}</strong>
              <span className="admin-review-meta">
                <span>{formatSlovakDate(tournament.date)}</span>
                <span>{tournament.venue}</span>
                <span className="admin-status-pill">{t(`status.${tournament.status}`)}</span>
                {tournament.ownerEmail !== undefined && <span>{tournament.ownerEmail ? t('list.owner', { email: tournament.ownerEmail }) : t('list.noOwner')}</span>}
              </span>
            </div>
            <div className="admin-review-actions">
              {actionsFor(tournament.status, platformAdmin.data === true).map((action) => (
                <Link
                  key={action}
                  className={action === 'delete' ? 'admin-danger-button' : 'admin-secondary-button'}
                  to={ACTION_PATH[action]}
                  params={{ tournamentId: tournament.id }}
                  aria-label={t(`action.${action}Label`, { name: tournament.name })}
                >
                  {t(`action.${action}`)}
                </Link>
              ))}
              <Link
                className="admin-primary-button"
                to="/admin/t/$tournamentId/setup"
                params={{ tournamentId: tournament.id }}
                aria-label={t('list.openLabel', { name: tournament.name })}
              >
                {t('list.open')}
              </Link>
            </div>
          </li>
        ))}
      </ol>
    );
  })();

  return (
    <section className="admin-panel tournaments-screen" aria-label={t('list.label')}>
      {done && (
        <p ref={status} tabIndex={-1} className="admin-review-quiet tournaments-done" role="status">
          {t(`list.done.${done}`)}
        </p>
      )}
      <div className="tournaments-toolbar">
        <Link className="admin-primary-button" to="/admin/new">
          <Plus aria-hidden="true" />
          {t('list.create')}
        </Link>
      </div>
      {body}
    </section>
  );
}
