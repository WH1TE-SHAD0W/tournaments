import { useTranslation } from 'react-i18next';
import type { LiveScore } from '@/lib/live';
import type { PublicFixture } from './public-api';
import { tableDisplay } from '@/features/player/player-model';
import { matchRowView } from './match-model';

const STATUS_CLASS = { live: 'in-play', upcoming: 'scheduled', final: 'completed', cancelled: 'completed' } as const;

/**
 * One match, ported from the prototype's `MatchRow`: status, division and group, round, both full names with the
 * points of every set, the table and the set in play. Names only, never age or sex (PRV-001). The prototype's
 * "more" button and start time are not built (no requirement asks for them, and matches have no set times).
 */
export function MatchRow({
  match,
  context,
  live,
  showTable = false,
}: {
  match: PublicFixture;
  /** "Division · Skupina A", or nothing inside a group card. */
  context?: string;
  live?: LiveScore;
  showTable?: boolean;
}) {
  const { t } = useTranslation('dashboard');
  const view = matchRowView(match, live);
  const table = tableDisplay(match.tableLabel);
  const round =
    match.stage === 'group' ? t('match.round', { round: match.round }) : t(`match.stage.${match.stage}`);
  const scores = (list: number[]) =>
    list.length ? (
      list.map((score, index) => (
        <b key={index} className={index === view.current ? 'current-game' : ''}>
          {score}
        </b>
      ))
    ) : (
      <i>{t('match.noScore')}</i>
    );
  return (
    <div className={`match-row ${view.kind === 'live' ? 'match-live' : ''}`} data-match-id={match.id} data-status={match.status}>
      <div className="match-main">
        <div className="match-kicker">
          <span className={`match-status ${STATUS_CLASS[view.kind]}`}>
            {view.kind === 'live' && <span className="live-pulse" aria-hidden="true" />}
            {t(`match.status.${match.status}`)}
          </span>
          {context && <span>{context}</span>}
          <span className="match-round">{round}</span>
        </div>
        <div className="match-players">
          <span className={view.winner === 'A' ? 'match-winner' : ''}>{match.playerA?.name ?? t('match.unknownPlayer')}</span>
          <span className="match-game-scores">{scores(view.scoresA)}</span>
        </div>
        <div className="match-players second-player">
          <span className={view.winner === 'B' ? 'match-winner' : ''}>{match.playerB?.name ?? t('match.unknownPlayer')}</span>
          <span className="match-game-scores">{scores(view.scoresB)}</span>
        </div>
      </div>
      <div className="match-side">
        {showTable && table && (
          <span className="table-label">{table.hasWord ? table.text.toUpperCase() : t('match.table', { label: table.text })}</span>
        )}
        {view.setNumber !== null && <span className="match-time">{t('match.set', { set: view.setNumber })}</span>}
      </div>
    </div>
  );
}
