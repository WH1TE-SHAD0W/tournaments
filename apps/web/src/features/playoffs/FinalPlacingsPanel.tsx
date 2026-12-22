import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { CircleAlert, Flag, Medal, Trophy } from 'lucide-react';
import { RpcError, RpcNetworkError } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';
import { adminKey } from '../admin/admin-api';
import { EmptyState, PanelHeading } from '../admin/shared';
import { PlayoffsConfirmDialog } from './PlayoffsConfirmDialog';
import { completeDivision, fetchPlacings, placingsKey, type FinalPlacingsView } from './playoffs-api';
import { completeFailure, waitingKey } from './playoffs-model';
import { PlayerName } from '@/components/PlayerName';

/**
 * BRK-006 item 1: the division's final placings and completing the division. No v0 design (ADR 0015): composed from
 * the prototype's panel (`admin-panel`, `PanelHeading`), its player rows (`admin-group-player`, `admin-seed-pill`), its
 * status dot (`admin-bracket-status`), the trophy and medal icons of the bracket and dashboard, and the playoffs
 * screen's in-app confirmation. Names in full; nothing else about a player is shown.
 */
export function FinalPlacingsPanel({
  divisionId,
  divisionName,
  fromGroup = false,
}: {
  divisionId: string;
  divisionName: string;
  /** BRK-006 item 4 (#1321): a division without a bracket, whose placings are its group standings. */
  fromGroup?: boolean;
}) {
  const { t } = useTranslation('playoffs');
  const queryClient = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const query = useQuery({ queryKey: placingsKey(divisionId), queryFn: () => fetchPlacings(queryClient, divisionId) });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: adminKey('playoffs', divisionId) });
    void queryClient.invalidateQueries({ queryKey: adminKey('divisions') });
  };

  const mutation = useMutation({
    mutationFn: (version: string) => completeDivision(queryClient, divisionId, version),
    onSuccess: (view) => {
      setDialogOpen(false);
      queryClient.setQueryData(placingsKey(divisionId), view);
      setNotice({ tone: 'ok', text: t('placings.complete.done', { division: divisionName }) });
      refresh();
    },
    onError: (error) => {
      // A lost answer keeps the dialog open, so the same request is sent again with the same request id.
      if (error instanceof RpcNetworkError) return;
      setDialogOpen(false);
      setNotice({ tone: 'error', text: failureText(t, error) });
      refresh();
    },
  });

  const heading = <PanelHeading eyebrow={t('placings.eyebrow', { division: divisionName.toUpperCase() })} title={t('placings.title')} />;

  if (query.isError) {
    // A failed load never looks like "not decided yet": it says so and offers a retry.
    return (
      <section className="admin-panel bracket-placings" aria-label={t('placings.title')}>
        {heading}
        <div className="bracket-error" role="alert">
          <EmptyState title={t('placings.errorTitle')} detail={t('placings.errorDetail')} />
          <button type="button" className="admin-secondary-button" onClick={() => void query.refetch()}>
            {t('preview.retry')}
          </button>
        </div>
      </section>
    );
  }
  if (query.isPending) {
    return (
      <section className="admin-panel bracket-placings" aria-label={t('placings.title')}>
        {heading}
        <p className="bracket-muted" role="status">
          {t('placings.loading')}
        </p>
      </section>
    );
  }

  const view = query.data;
  const ready = view.status === 'fixed' && view.canComplete && view.version !== null;
  const why = view.status === 'waiting' ? t(waitingKey(view.reason)) : view.status === 'no_bracket' ? t('placings.noBracket') : null;

  return (
    <section className="admin-panel bracket-placings" aria-label={t('placings.title')}>
      <div className="bracket-placings-head">
        {heading}
        <span className={`admin-bracket-status bracket-placings-status-${view.status}`}>
          <i />
          {t(`placings.status.${view.status}`)}
        </span>
      </div>

      {notice && (
        <div className={`bracket-notice bracket-notice-${notice.tone}`} role={notice.tone === 'error' ? 'alert' : 'status'}>
          <strong>{notice.text}</strong>
        </div>
      )}

      {why !== null && (
        <p className="bracket-muted" id="placings-why">
          {why}
        </p>
      )}

      {view.placings.length > 0 && <PlacingsList view={view} fromGroup={fromGroup} />}

      {view.status === 'completed' && (
        <div className="bracket-notice bracket-notice-ok" role="status">
          <strong>{t('placings.completedTitle')}</strong>
          <span>{t('placings.completedDetail')}</span>
        </div>
      )}

      {(view.status === 'fixed' || view.status === 'waiting') && (
        <div className="bracket-confirm">
          {ready ? (
            <p className="bracket-muted">{t('placings.complete.hint')}</p>
          ) : (
            <p className="bracket-confirm-why" id="placings-complete-why">
              <CircleAlert aria-hidden="true" />
              {t(fromGroup ? 'placings.complete.blockedGroup' : 'placings.complete.blocked')}
            </p>
          )}
          <button
            type="button"
            className="admin-small-primary"
            disabled={!ready || mutation.isPending}
            aria-describedby={ready ? undefined : 'placings-complete-why'}
            onClick={() => {
              mutation.reset();
              setNotice(null);
              setDialogOpen(true);
            }}
          >
            <Flag aria-hidden="true" />
            {t('placings.complete.button')}
          </button>
        </div>
      )}

      {dialogOpen && ready && (
        <PlayoffsConfirmDialog
          titleId="placings-complete-title"
          icon={<Trophy aria-hidden="true" />}
          title={t('placings.complete.dialogTitle', { division: divisionName })}
          cancelLabel={t('placings.complete.cancel')}
          submitLabel={t('placings.complete.submit')}
          busyLabel={t('placings.complete.saving')}
          busy={mutation.isPending}
          error={mutation.isError ? failureText(t, mutation.error) : null}
          onCancel={() => setDialogOpen(false)}
          onConfirm={() => mutation.mutate(view.version ?? '')}
        >
          <p>{t('placings.complete.dialogPlaces', { n: view.placings.length })}</p>
          <p>{t(fromGroup ? 'placings.complete.dialogFinalGroup' : 'placings.complete.dialogFinal')}</p>
        </PlayoffsConfirmDialog>
      )}
    </section>
  );
}

function PlacingsList({ view, fromGroup }: { view: FinalPlacingsView; fromGroup: boolean }) {
  const { t } = useTranslation('playoffs');
  const rows = [...view.placings].sort((a, b) => a.place - b.place);
  return (
    <>
      <ol className="bracket-qualifier-list bracket-placings-list" aria-label={t('placings.listLabel')}>
        {rows.map((p) => (
          <li className="admin-group-player bracket-placing" key={p.playerId} data-place={p.place}>
            <span className="admin-seed-pill">{t('placings.pill', { place: p.place })}</span>
            <span className="admin-group-player-name">
              <strong><PlayerName player={p} /></strong>
            </span>
            <span className={`bracket-mark bracket-placing-mark bracket-placing-${p.place}`}>
              {p.place === 1 ? <Trophy aria-hidden="true" /> : <Medal aria-hidden="true" />}
              {t('placings.place', { place: p.place })}
            </span>
          </li>
        ))}
      </ol>
      {fromGroup && <p className="bracket-muted">{t('placings.fromGroup')}</p>}
      {!fromGroup && rows.length === 3 && <p className="bracket-muted">{t('placings.noThirdPlace')}</p>}
      {!fromGroup && rows.length === 2 && <p className="bracket-muted">{t('placings.finalOnly')}</p>}
    </>
  );
}

type T = ReturnType<typeof useTranslation<'playoffs'>>['t'];

/** What a failed completion says: a lost answer, or the server's code (and its field) keyed to Slovak text. */
function failureText(t: T, error: unknown): string {
  if (error instanceof RpcNetworkError) return t('preview.noAnswer');
  const failure = completeFailure(error instanceof RpcError ? error.code : 'INTERNAL_ERROR', error instanceof RpcError ? error.field : undefined);
  return failure.key ? t(failure.key) : translateErrorCode(failure.code);
}
