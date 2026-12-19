import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CircleAlert, LayoutGrid, TimerReset, Wifi } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { tableDisplay } from '@/features/player/player-model';
import { dashboardKeys, fetchTables } from './public-api';
import { tableCardView, type TableCardView } from './tables-model';
import { PlayerMarks } from './PlayerMarks';
import { usePublicLive } from './usePublicLive';
import { formatElapsed } from '@/features/referee/server-clock';
import { timeoutLeftMs, tvClockOffset } from '@/features/tv/tv-clock';

/**
 * The page's clock in server time (DSH-002 item 3, #1086), read once a second like the TV's (`useClock` in TvScreen):
 * a timeout's countdown ticks from it. The offset comes from the tables read (tv-clock.ts).
 */
function useServerNow(): number {
  const [now, setNow] = useState(() => Date.now() + tvClockOffset());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now() + tvClockOffset()), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

const STATE_CLASS = { in_play: 'live', free: 'available', out_of_service: 'out' } as const;

/**
 * The Tables tab (DSH-002), ported from the prototype's `TablesView` and `table-card`: one card per table with its
 * status (free, in play, out of service), the match in play with its sets and the points of the set in play, and
 * the next match of the table's own queue. Kept live (DSH-001 item 2): a change of a table's live feed reads the
 * list again, and the points of the match in play move with the score feed. Names only, never age or sex (PRV-001).
 * The prototype's per-card "more" button and division line are not built: the public snapshot has neither a menu
 * nor the division of a match, and no requirement asks for them.
 */
export function TablesTab() {
  const { t } = useTranslation('dashboard');
  const list = useQuery({
    queryKey: dashboardKeys.tables,
    queryFn: ({ signal }) => fetchTables(signal),
  });
  const { refetch } = list;
  const live = usePublicLive(() => void refetch({ cancelRefetch: false }));
  const views = (list.data ?? []).map((table) => tableCardView(table, table.current ? live.get(table.current.matchId) : undefined));
  const now = useServerNow();

  if (list.isPending) {
    return <p className="tab-state" role="status">{t('tables.loading')}</p>;
  }
  if (list.isError) {
    return (
      <div className="tab-state tab-error" role="alert">
        <CircleAlert aria-hidden="true" />
        <strong>{t('tables.error')}</strong>
        <button type="button" className="outline-action" onClick={() => void list.refetch()}>
          {t('tables.retry')}
        </button>
      </div>
    );
  }
  const tables = list.data;
  if (tables.length === 0) {
    return (
      <div className="tab-state" role="status">
        <span className="coming-soon-icon" aria-hidden="true"><LayoutGrid /></span>
        <strong>{t('tables.empty')}</strong>
        <span>{t('tables.emptyText')}</span>
      </div>
    );
  }

  return (
    <section className="tables-tab" aria-label={t('tabs.tables')}>
      <ul className="table-view-grid">
        {views.map((view) => (
          <li key={view.id} className="table-view-item"><TableCard view={view} now={now} /></li>
        ))}
      </ul>
    </section>
  );
}

function TableCard({ view, now }: { view: TableCardView; now: number }) {
  const { t } = useTranslation('dashboard');
  const table = tableDisplay(view.label);
  const tableName = table?.hasWord ? table.text : t('match.table', { label: table?.text ?? view.label });
  const titleId = `table-${view.id}-title`;
  const playing = view.status === 'in_play';
  const current = view.current;
  const next = view.next;
  // DSH-002 item 3 (#1086): while a timeout runs the match block becomes the timeout view (who, the countdown, the score).
  const timeoutLeft = current?.timeout ? timeoutLeftMs(current.timeout.endsAt, now) : null;
  const timeoutName = current?.timeout ? ((current.timeout.side === 'A' ? current.playerA : current.playerB) ?? t('match.unknownPlayer')) : '';
  return (
    <article
      className={`table-card ${playing ? 'table-card-live' : ''}`}
      aria-labelledby={titleId}
      data-table-id={view.id}
      data-status={view.status}
    >
      <div className="table-card-top">
        <h2 id={titleId} className="table-number">{tableName}</h2>
        <span className={`table-state ${STATE_CLASS[view.status]}`}>
          {playing && <span className="live-pulse" aria-hidden="true" />}
          {t(`tables.status.${view.status}`)}
        </span>
      </div>
      {current && timeoutLeft !== null && (
        <div
          className="table-timeout-view"
          role="timer"
          aria-label={t('tables.timeout.label', { name: timeoutName, left: formatElapsed(timeoutLeft) })}
        >
          <span className="table-set">
            <TimerReset aria-hidden="true" />
            {t('tables.timeout.title')}
          </span>
          <strong className="table-timeout-left">{formatElapsed(timeoutLeft)}</strong>
          <span className="table-timeout-who">{timeoutName}</span>
        </div>
      )}
      {current ? (
        <div className={`table-current ${timeoutLeft !== null ? 'table-current-timeout' : ''}`} data-match-id={current.matchId}>
          {/* DSH-002 item 1 (#1250): a scoreboard row per player, the sets won beside the points of the set in play. */}
          <div className="table-score-head" aria-hidden="true">
            <span>{t('tables.setsCaption')}</span>
            <span>{t('tables.pointsCaption')}</span>
          </div>
          <div className="table-match-player">
            <span>
              {current.playerA ?? t('match.unknownPlayer')}
              <PlayerMarks marks={current.marksA} />
            </span>
            <span className="table-score" aria-label={t('tables.scoreLabel', { sets: current.setsA, points: current.pointsA })}>
              <strong className="table-sets">{current.setsA}</strong>
              <strong className="table-points">{current.pointsA}</strong>
            </span>
          </div>
          <div className="table-match-player muted-player">
            <span>
              {current.playerB ?? t('match.unknownPlayer')}
              <PlayerMarks marks={current.marksB} />
            </span>
            <span className="table-score" aria-label={t('tables.scoreLabel', { sets: current.setsB, points: current.pointsB })}>
              <strong className="table-sets">{current.setsB}</strong>
              <strong className="table-points">{current.pointsB}</strong>
            </span>
          </div>
        </div>
      ) : (
        <div className="available-table">
          <span className="empty-table-icon" aria-hidden="true"><Wifi /></span>
          <span>{t(view.status === 'out_of_service' ? 'tables.outText' : 'tables.readyText')}</span>
        </div>
      )}
      <div className="table-next">
        <span className="table-next-label">{t('tables.nextMatch')}</span>
        {next ? (
          <span className="table-next-players">
            {next.playerA ?? t('match.unknownPlayer')} <i>{t('tables.versus')}</i> {next.playerB ?? t('match.unknownPlayer')}
            {next.called && <span className="table-called">{t('match.status.called')}</span>}
          </span>
        ) : (
          <span className="table-next-players muted-player">{t('tables.noNext')}</span>
        )}
      </div>
    </article>
  );
}
