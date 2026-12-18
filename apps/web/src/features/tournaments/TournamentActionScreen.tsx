import '../players/players.css';
import './tournaments.css';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { translateErrorCode } from '@/lib/i18n';
import { RpcError, isUnanswered } from '@/lib/rpc';
import { adminRequest } from '../admin/admin-api';
import { fetchSetup, setupKey } from '../setup/setup-api';
import { formatSlovakDate } from '../setup/setup-model';
import { TOURNAMENTS_KEY, runTournamentAction, type TournamentAction, type TournamentState } from './tournaments-api';

type Refusal = { kind: 'status' } | { kind: 'players' } | { kind: 'forbidden' } | { kind: 'unknown' } | { kind: 'other'; code: string };

function refusalOf(error: unknown): Refusal {
  if (isUnanswered(error)) return { kind: 'unknown' };
  if (error instanceof RpcError) {
    if (error.status === 409 && error.field === 'players') return { kind: 'players' };
    if (error.status === 409) return { kind: 'status' };
    if (error.status === 403) return { kind: 'forbidden' };
    return { kind: 'other', code: error.code };
  }
  return { kind: 'other', code: 'INTERNAL_ERROR' };
}

/**
 * The confirmation screen of archiving, unarchiving or deleting the chosen tournament (ADM-012 item 3): it names the
 * tournament (name, date, venue, state), says what the action does and what it keeps, and runs it only on the confirm
 * button. The server checks the state and writes the audit entry; a refusal is said here and nothing changes. After
 * the action the console goes back to the list, which says what was done. Composed from the setup screen's
 * confirmation dialog as a screen of its own (ADR 0015).
 */
export function TournamentActionScreen({ tournamentId, action }: { tournamentId: string; action: TournamentAction }) {
  const { t } = useTranslation('tournaments');
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [refusal, setRefusal] = useState<Refusal | null>(null);

  // The same read as the console frame's (the frame shows "not found" for another owner's or an unknown id).
  const tournament = useQuery({ queryKey: setupKey, queryFn: () => adminRequest(queryClient, fetchSetup), retry: false });

  const run = useMutation({
    mutationFn: () => adminRequest(queryClient, () => runTournamentAction(tournamentId, action)),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: TOURNAMENTS_KEY });
      await navigate({ to: '/admin', search: { done: action } });
    },
    onError: (error) => {
      const found = refusalOf(error);
      setRefusal(found);
      // The state may have changed meanwhile: read it again, so the screen names the current one.
      if (found.kind === 'status') void queryClient.invalidateQueries({ queryKey: setupKey });
    },
  });

  if (tournament.isPending || !tournament.data) {
    return (
      <p className="admin-review-quiet" role="status">
        {t('confirm.loading')}
      </p>
    );
  }

  const record = tournament.data;
  const statusText = t(`status.${record.status as TournamentState}`);
  const refusalText = (() => {
    if (!refusal) return null;
    if (refusal.kind === 'status') return t('confirm.refused.status', { status: statusText });
    if (refusal.kind === 'players') return t('confirm.refused.players');
    if (refusal.kind === 'forbidden') return t('confirm.refused.forbidden');
    if (refusal.kind === 'unknown') return t('confirm.refused.unknown');
    return translateErrorCode(refusal.code);
  })();

  return (
    <section className="admin-panel tournaments-confirm" aria-labelledby="tournament-action-title">
      <div className="admin-eyebrow">{t('confirm.eyebrow')}</div>
      <h1 id="tournament-action-title">{t(`confirm.${action}.title`)}</h1>
      <p className="tournaments-subject">
        {record.name}
        <br />
        <span className="admin-review-meta">{t('confirm.details', { date: formatSlovakDate(record.date), venue: record.venue, status: statusText })}</span>
      </p>
      <p>{t(`confirm.${action}.text`, { name: record.name })}</p>
      {refusalText && (
        <p className="tournaments-refusal" role="alert">
          {refusalText}
        </p>
      )}
      <div className="tournaments-actions">
        <button
          type="button"
          className={action === 'delete' ? 'admin-danger-button' : 'admin-primary-button'}
          disabled={run.isPending}
          onClick={() => {
            setRefusal(null);
            run.mutate();
          }}
        >
          {run.isPending ? t('confirm.busy') : t(`confirm.${action}.submit`)}
        </button>
        <Link className="admin-secondary-button" to="/admin">
          {t('confirm.cancel')}
        </Link>
      </div>
    </section>
  );
}
