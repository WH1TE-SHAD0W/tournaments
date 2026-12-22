import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Ban, CircleAlert, Flag } from 'lucide-react';
import { RpcError, RpcNetworkError } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';
import { EmptyState, PanelHeading } from '../admin/shared';
import { PlayoffsConfirmDialog } from './PlayoffsConfirmDialog';
import {
  fetchUnplayedMatches,
  forceUnplayedMatch,
  unplayedKey,
  type ForceAction,
  type GroupStageView,
  type UnplayedMatch,
} from './playoffs-api';
import { PlayerName } from '@/components/PlayerName';
import { playerNameText } from '@/lib/player-name';

/** One chosen action, waiting in the confirmation. */
interface Pending {
  match: UnplayedMatch;
  action: ForceAction;
}

/** What a refused forced action says: a stale row or a match that has started get their own text; else the code's. */
function forceFailureKey(error: unknown): { key: 'unplayed.stale' | 'unplayed.invalidState' | 'preview.noAnswer' } | { code: string } {
  if (error instanceof RpcNetworkError) return { key: 'preview.noAnswer' };
  const code = error instanceof RpcError ? error.code : 'INTERNAL_ERROR';
  if (code === 'STALE_VERSION') return { key: 'unplayed.stale' };
  if (code === 'INVALID_STATE') return { key: 'unplayed.invalidState' };
  return { code };
}

/**
 * BRK-001 item 2: while the division's group stage is not complete, the unplayed group matches, each with a walkover for
 * either player or a cancellation behind an in-app confirmation. No v0 design (ADR 0015): composed from the prototype's
 * panel (`admin-panel`, `PanelHeading`), its data table (`admin-data-table`), the referee console's walkover wording
 * ("Kontumácia") and the playoffs screen's confirmation dialog. Names in full; nothing else about a player is shown.
 * Each action sends the match's version and the typed client's request id; the answer's group stage tells the preview
 * whether it opened (`onForced`).
 */
export function UnplayedMatchesPanel({
  divisionId,
  onForced,
  onFailed,
}: {
  divisionId: string;
  onForced: (action: ForceAction, groupStage: GroupStageView) => void;
  onFailed: (text: string) => void;
}) {
  const { t } = useTranslation('playoffs');
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<Pending | null>(null);

  const query = useQuery({ queryKey: unplayedKey(divisionId), queryFn: () => fetchUnplayedMatches(queryClient, divisionId) });

  const failureText = (error: unknown) => {
    const failure = forceFailureKey(error);
    return 'key' in failure ? t(failure.key) : translateErrorCode(failure.code);
  };

  const mutation = useMutation({
    mutationFn: (p: Pending) => forceUnplayedMatch(queryClient, divisionId, p.match, p.action),
    onSuccess: (answer, p) => {
      setPending(null);
      onForced(p.action, answer.groupStage);
    },
    onError: (error) => {
      // A lost answer keeps the dialog open, so the same action is sent again with the same request id.
      if (error instanceof RpcNetworkError) return;
      setPending(null);
      onFailed(failureText(error));
    },
  });

  const open = (match: UnplayedMatch, action: ForceAction) => {
    mutation.reset();
    setPending({ match, action });
  };

  const count = query.data?.matches.length ?? 0;
  const heading = <PanelHeading eyebrow={t('unplayed.eyebrow', { n: count })} title={t('unplayed.title')} />;

  if (query.isError) {
    return (
      <section className="admin-panel bracket-unplayed" aria-label={t('unplayed.title')}>
        {heading}
        <div className="bracket-error" role="alert">
          <EmptyState title={t('unplayed.errorTitle')} detail={t('preview.errorDetail')} />
          <button type="button" className="admin-secondary-button" onClick={() => void query.refetch()}>
            {t('preview.retry')}
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="admin-panel bracket-unplayed" aria-label={t('unplayed.title')}>
      {heading}
      <p className="bracket-confirm-why">
        <CircleAlert aria-hidden="true" />
        {t('unplayed.why')}
      </p>
      <p className="bracket-muted">{t('unplayed.detail')}</p>

      {query.isPending && (
        <p className="bracket-muted" role="status">
          {t('unplayed.loading')}
        </p>
      )}
      {query.isSuccess && count === 0 && <p className="bracket-muted">{t('unplayed.none')}</p>}
      {query.isSuccess && count > 0 && (
        <div className="admin-table-scroll">
          <table className="admin-data-table bracket-unplayed-table">
            <caption className="sr-only">{t('unplayed.title')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('unplayed.group')}</th>
                <th scope="col">{t('unplayed.match')}</th>
                <th scope="col">{t('unplayed.state')}</th>
                <th scope="col">{t('unplayed.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {query.data.matches.map((m) => (
                <tr key={m.id} data-match={m.id}>
                  <td>
                    <strong>{m.groupName ?? t('unplayed.noGroup')}</strong>
                    <span className="bracket-muted">{t('unplayed.round', { n: m.round })}</span>
                  </td>
                  <td>
                    <strong><PlayerName player={m.playerA} /></strong>
                    <span className="bracket-muted"> {t('unplayed.versus')} </span>
                    <strong><PlayerName player={m.playerB} /></strong>
                  </td>
                  <td>
                    <span className="admin-bracket-status">{t(`unplayed.status.${m.status}`)}</span>
                    {m.tableLabel !== null && <span className="bracket-muted">{t('unplayed.table', { label: m.tableLabel })}</span>}
                  </td>
                  <td>
                    {m.forceable ? (
                      <div className="bracket-unplayed-actions">
                        {(['A', 'B'] as const).map((side) => (
                          <button
                            key={side}
                            type="button"
                            className="admin-secondary-button"
                            disabled={mutation.isPending}
                            onClick={() => open(m, { kind: 'walkover', winner: side })}
                          >
                            <Flag aria-hidden="true" />
                            {t('unplayed.walkoverFor', { name: playerNameText(side === 'A' ? m.playerA : m.playerB) })}
                          </button>
                        ))}
                        <button
                          type="button"
                          className="admin-secondary-button"
                          disabled={mutation.isPending}
                          onClick={() => open(m, { kind: 'cancel' })}
                        >
                          <Ban aria-hidden="true" />
                          {t('unplayed.cancelMatch')}
                        </button>
                      </div>
                    ) : (
                      <span className="bracket-muted">{t('unplayed.inPlay')}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pending && (
        <ForceDialog
          pending={pending}
          busy={mutation.isPending}
          error={mutation.isError ? failureText(mutation.error) : null}
          onCancel={() => setPending(null)}
          onConfirm={() => mutation.mutate(pending)}
        />
      )}
    </section>
  );
}

function ForceDialog({
  pending,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  pending: Pending;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation('playoffs');
  const { match, action } = pending;
  const where = { group: match.groupName ?? t('unplayed.noGroup'), round: match.round };
  if (action.kind === 'walkover') {
    const winner = playerNameText(action.winner === 'A' ? match.playerA : match.playerB);
    const loser = playerNameText(action.winner === 'A' ? match.playerB : match.playerA);
    return (
      <PlayoffsConfirmDialog
        titleId="unplayed-walkover-title"
        icon={<Flag aria-hidden="true" />}
        title={t('unplayed.walkoverTitle')}
        cancelLabel={t('unplayed.back')}
        submitLabel={t('unplayed.walkoverSubmit')}
        busyLabel={t('unplayed.saving')}
        busy={busy}
        error={error}
        onCancel={onCancel}
        onConfirm={onConfirm}
      >
        <p>{t('unplayed.walkoverText', { winner, loser, ...where })}</p>
        <p>{t('unplayed.walkoverScore')}</p>
      </PlayoffsConfirmDialog>
    );
  }
  return (
    <PlayoffsConfirmDialog
      titleId="unplayed-cancel-title"
      icon={<Ban aria-hidden="true" />}
      title={t('unplayed.cancelTitle')}
      cancelLabel={t('unplayed.back')}
      submitLabel={t('unplayed.cancelSubmit')}
      busyLabel={t('unplayed.saving')}
      busy={busy}
      error={error}
      onCancel={onCancel}
      onConfirm={onConfirm}
    >
      <p>{t('unplayed.cancelText', { a: playerNameText(match.playerA), b: playerNameText(match.playerB), ...where })}</p>
      <p>{t('unplayed.cancelEffect')}</p>
    </PlayoffsConfirmDialog>
  );
}
