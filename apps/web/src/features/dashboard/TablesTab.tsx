import { useQuery } from '@tanstack/react-query';
import { CircleAlert, LayoutGrid, Wifi } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { tableDisplay } from '@/features/player/player-model';
import { dashboardKeys, fetchTables } from './public-api';
import { tableCardView, type TableCardView } from './tables-model';
import { PlayerMarks } from './PlayerMarks';
import { usePublicLive } from './usePublicLive';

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
        {tables.map((table) => {
          const view = tableCardView(table, table.current ? live.get(table.current.matchId) : undefined);
          return <li key={table.id} className="table-view-item"><TableCard view={view} /></li>;
        })}
      </ul>
    </section>
  );
}

function TableCard({ view }: { view: TableCardView }) {
  const { t } = useTranslation('dashboard');
  const table = tableDisplay(view.label);
  const tableName = table?.hasWord ? table.text : t('match.table', { label: table?.text ?? view.label });
  const titleId = `table-${view.id}-title`;
  const playing = view.status === 'in_play';
  const current = view.current;
  const next = view.next;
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
      {current ? (
        <div className="table-current" data-match-id={current.matchId}>
          <div className="table-match-player">
            <span>
              {current.playerA ?? t('match.unknownPlayer')}
              <PlayerMarks marks={current.marksA} />
            </span>
            <strong>{current.setsA}</strong>
          </div>
          <div className="table-match-player muted-player">
            <span>
              {current.playerB ?? t('match.unknownPlayer')}
              <PlayerMarks marks={current.marksB} />
            </span>
            <strong>{current.setsB}</strong>
          </div>
          <span className="table-set">
            {t('tables.set', { set: current.setNumber, a: current.pointsA, b: current.pointsB })}
          </span>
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
