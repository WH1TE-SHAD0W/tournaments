import { useTranslation } from 'react-i18next';
import { setsNeededToWin } from '@tournaments/rules';
import type { LiveScore } from '@/lib/live';
import type { PublicTable } from './tv-api';

/**
 * One table on the TV (DSH-007 item 2), ported from the prototype's `LiveTvMode` card: the label and the match
 * format, both full names with the points of the set in play, the sets won ("SETY … 1 : 0") and the status
 * ("SET PREBIEHA" / "ZÁPAS UKONČENÝ"). The live score of the table's channel wins over the read when it is for the
 * same match. A table with nothing in play shows its called match (TAB-005 item 1) or that it is free or out of
 * service. Only public fields reach it: names, scores, the label and statuses (PRV-001).
 */
export function TvTableCard({ table, live }: { table: PublicTable; live: LiveScore | undefined }) {
  const { t } = useTranslation('tv');
  const current = table.current;
  const label = t('table.label', { label: table.label });
  const called = !current && table.status !== 'out_of_service' && table.queue[0]?.called ? table.queue[0] : null;

  if (!current) {
    return (
      <article className="tv-court-card" data-table-id={table.id} data-state={called ? 'called' : table.status} aria-label={label}>
        <div className="tv-court-top">
          <span>{label}</span>
        </div>
        {called ? (
          <>
            <div className="tv-player-row">
              <span className="tv-player-name">{called.playerA ?? t('table.unknownPlayer')}</span>
            </div>
            <div className="tv-player-row">
              <span className="tv-player-name">{called.playerB ?? t('table.unknownPlayer')}</span>
            </div>
            <div className="tv-duration tv-card-status">
              <small>{t('table.status.called')}</small>
            </div>
          </>
        ) : (
          <div className="tv-player-row tv-table-idle">
            <span>{table.status === 'out_of_service' ? t('table.outOfService') : t('table.free')}</span>
          </div>
        )}
      </article>
    );
  }

  const score = live && live.match === current.matchId ? live : current;
  const [pointsA, pointsB] = score.points;
  const [setsA, setsB] = score.sets;
  const format = current.bestOf === 3 || current.bestOf === 5 || current.bestOf === 7 ? current.bestOf : null;
  const finished = format !== null && Math.max(setsA, setsB) >= setsNeededToWin(format);
  const pill =
    current.bestOf === 3
      ? t('table.bestOf3')
      : current.bestOf === 5
        ? t('table.bestOf5')
        : current.bestOf === 7
          ? t('table.bestOf7')
          : null;
  return (
    <article
      className={`tv-court-card ${finished ? '' : 'tv-active-session'}`}
      data-table-id={table.id}
      data-state={finished ? 'finished' : 'in_play'}
      aria-label={label}
    >
      <div className="tv-court-top">
        <span>{label}</span>
        {pill && <span className="tv-game-pill">{pill}</span>}
      </div>
      <div className="tv-player-row">
        <span className="tv-player-name">{current.playerA ?? t('table.unknownPlayer')}</span>
        <strong>{pointsA}</strong>
      </div>
      <div className="tv-player-row">
        <span className="tv-player-name">{current.playerB ?? t('table.unknownPlayer')}</span>
        <strong>{pointsB}</strong>
      </div>
      <div className="tv-set-history">
        <span>{t('table.sets')}</span>
        {setsA + setsB === 0 && <i>{t('table.noFinishedSet')}</i>}
        <strong>{t('table.setsValue', { a: setsA, b: setsB })}</strong>
      </div>
      <div className="tv-duration tv-card-status">
        <small>{finished ? t('table.status.finished') : t('table.status.inPlay')}</small>
      </div>
    </article>
  );
}
