import '../players/players.css';
import './control-room.css';

import { useEffect, useMemo, useRef, useState } from 'react';
import { skipToken, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, CircleAlert, Table2, WifiOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { liveKeys, useLiveAllTables, useLiveConnection, type LiveTableEntry } from '@/lib/live';
import { adminRequest } from '../admin/admin-api';
import { EmptyState } from '../admin/shared';
import { BoardFlagsSection } from './IssueFlagsPanel';
import { flagsKey } from './flags-api';
import { PendingMovesPanel } from './PendingMovesPanel';
import { pendingMovesKey } from './pending-moves-api';
import { TableServiceControl } from './TableServiceControl';
import { MatchTakeoverControl } from './MatchTakeoverControl';
import { PlayerMarks } from '../dashboard/PlayerMarks';
import { marksOf } from '../dashboard/player-marks';
import { boardKey, fetchBoard, type BoardMatch, type BoardQueueItem, type BoardTable } from './board-api';
import { cardState, liveMatch, needsReload, queueRows, type CardState } from './board-model';
import { QueuePanel } from './QueuePanel';
import { GroupsPanel } from './GroupsPanel';
import { groupText } from './group-model';
import { useGroupMove } from './useGroupMove';
import { draggedId, placeRequest, takesMatches } from './queue-model';
import { useQueueChange, type QueueChanger } from './useQueueChange';

/** While the live socket is down, the board is read again this often (LIV-006, the 3-second polling fallback). */
export const BOARD_POLL_MS = 3_000;
/** A change that needs a new read of the board waits this long, so a burst of events costs one read. */
export const BOARD_RELOAD_DELAY_MS = 250;

const STATUS_CLASS: Record<CardState, string> = {
  playing: 'is-playing',
  queued: 'is-queued',
  free: 'is-free',
  out: 'is-out',
};

/**
 * The control room board (TAB-006 AC1), ported from the prototype's `ControlView`: every table with its status, the
 * match in play and its queue, kept live. The board is read from `GET /api/admin/tables/board`; every table on it is
 * followed through the shared live socket (`lib/live`). A score event of the match on the board is merged into the
 * card at once; any other change of a table (queue, match, table, stage, a gap) reads the board again. While the
 * socket is down the board is read every 3 seconds. The open issue flags are listed with resolve (TAB-006 item 2,
 * IssueFlagsPanel) and each table can be taken out of service and back (TAB-001 item 2, TableServiceControl).
 * Queued matches are moved, reordered and swapped (TAB-004 AC1, TAB-006 item 3) in the queue panel (QueuePanel), and a
 * queued match dragged onto a table card goes to the end of that table's queue. Each card names its groups in play
 * order, and the groups panel (GroupsPanel) moves a whole group that has not started to another table (TAB-007). In
 * tap-to-confirm mode the waiting refills and swaps are listed with one confirm (TAB-003 item 4, PendingMovesPanel).
 * The match in play on a card can be taken over by the admin after a confirmation (SCO-004 AC3, TAB-006 item 3, MatchTakeoverControl).
 */
export function ControlRoomBoard() {
  const { t } = useTranslation('control-room');
  const queryClient = useQueryClient();
  const connection = useLiveConnection();
  const offline = connection.wanted && !connection.connected;

  const board = useQuery({
    queryKey: boardKey(),
    queryFn: () => adminRequest(queryClient, fetchBoard),
    retry: false,
    refetchInterval: offline ? BOARD_POLL_MS : false,
  });

  const tables = useMemo(() => board.data ?? [], [board.data]);
  const changer = useQueueChange(tables);
  const mover = useGroupMove(tables);
  const [dragged, setDragged] = useState<string | null>(null);
  const ids = useMemo(() => tables.map((table) => table.id), [tables]);
  useLiveAllTables(ids);

  const entries = useQueries({
    queries: ids.map((id) => ({
      queryKey: liveKeys.table(id),
      queryFn: skipToken,
      staleTime: Infinity,
    })),
    combine: (results) => results.map((result) => result.data as LiveTableEntry | undefined),
  });

  // Reads the board again when a table changed more than its score; a burst of changes costs one read.
  const { refetch } = board;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previous = useRef(new Map<string, LiveTableEntry | undefined>());
  useEffect(() => {
    let reload = false;
    tables.forEach((table, index) => {
      const next = entries[index];
      if (needsReload(table, previous.current.get(table.id), next)) reload = true;
      previous.current.set(table.id, next);
    });
    if (reload && timer.current === null) {
      timer.current = setTimeout(() => {
        timer.current = null;
        void refetch({ cancelRefetch: false });
        // A flag raised or resolved sends the same table event (TAB-006 item 2): the flags are read again too.
        void queryClient.invalidateQueries({ queryKey: flagsKey() });
        // Tap-to-confirm sends no event of its own: any board change may change the waiting list (TAB-003 item 4).
        void queryClient.invalidateQueries({ queryKey: pendingMovesKey() });
      }, BOARD_RELOAD_DELAY_MS);
    }
  }, [tables, entries, refetch, queryClient]);
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  // A socket that opens again may have missed events: read the board once more.
  const wasConnected = useRef(connection.connected);
  useEffect(() => {
    if (connection.connected && !wasConnected.current) {
      void refetch({ cancelRefetch: false });
      void queryClient.invalidateQueries({ queryKey: flagsKey() });
      void queryClient.invalidateQueries({ queryKey: pendingMovesKey() });
    }
    wasConnected.current = connection.connected;
  }, [connection.connected, refetch, queryClient]);

  const content = (() => {
    if (board.isPending) {
      return (
        <p className="control-room-status" role="status">
          {t('states.loading')}
        </p>
      );
    }
    if (board.isError && board.data === undefined) {
      return (
        <div className="control-room-status control-room-error" role="alert">
          <CircleAlert aria-hidden="true" />
          <strong>{t('states.error.title')}</strong>
          <span>{t('states.error.detail')}</span>
          <button type="button" className="admin-secondary-button" onClick={() => void board.refetch()}>
            {t('states.error.retry')}
          </button>
        </div>
      );
    }
    if (tables.length === 0) {
      return <EmptyState icon={<Table2 />} title={t('states.empty.title')} detail={t('states.empty.detail')} />;
    }
    const playing = tables.filter((table) => table.current !== null).length;
    const rows = queueRows(tables);
    return (
      <>
        <div className="admin-control-toolbar">
          <div>
            <span className="admin-live-indicator">
              <i />
              {t('playing', { count: playing })}
            </span>
            <span className="admin-muted-count">{t('queued', { count: rows.length })}</span>
          </div>
        </div>
        {board.isError && (
          <div className="admin-info-strip" role="status">
            <CircleAlert aria-hidden="true" />
            <span>{t('states.stale')}</span>
          </div>
        )}
        {offline && (
          <div className="admin-info-strip" role="status">
            <WifiOff aria-hidden="true" />
            <span>{t('states.offline')}</span>
          </div>
        )}
        <ul className="admin-table-cards" aria-label={t('tables')}>
          {tables.map((table, index) => (
            <TableCard
              key={table.id}
              table={table}
              current={liveMatch(table, entries[index])}
              tables={tables}
              changer={changer}
              dragged={dragged}
              onDrag={setDragged}
            />
          ))}
        </ul>
        <BoardFlagsSection pollMs={offline ? BOARD_POLL_MS : false} />
        <GroupsPanel tables={tables} mover={mover} />
        <PendingMovesPanel tables={tables} pollMs={offline ? BOARD_POLL_MS : false} />
        <QueuePanel tables={tables} changer={changer} dragged={dragged} onDrag={setDragged} />
      </>
    );
  })();

  return (
    <section className="admin-screen-content control-room" aria-label={t('title')}>
      {content}
    </section>
  );
}

/**
 * The two players of a card. For the match in play, each name carries that player's cards and used-timeout icon
 * (TAB-006 item 1, #1239), the public table's marks; the icon is always on here (the TV setting governs the TV only).
 */
function Players({ a, b, match }: { a: string | null; b: string | null; match?: BoardMatch }) {
  const { t } = useTranslation('control-room');
  const unknown = t('card.unknownPlayer');
  return (
    <strong>
      {a ?? unknown}
      {match && <PlayerMarks marks={marksOf(match, 'A')} />} <i>{t('card.versus')}</i> {b ?? unknown}
      {match && <PlayerMarks marks={marksOf(match, 'B')} />}
    </strong>
  );
}

function TableCard({
  table,
  current,
  tables,
  changer,
  dragged,
  onDrag,
}: {
  table: BoardTable;
  current: BoardMatch | null;
  tables: readonly BoardTable[];
  changer: QueueChanger;
  dragged: string | null;
  onDrag: (matchId: string | null) => void;
}) {
  const { t } = useTranslation('control-room');
  const state = cardState(table);
  const next: BoardQueueItem | undefined = table.queue[0];
  // A queued match dropped on a card goes to the end of its queue (TAB-004 AC1); an out-of-service table takes none.
  const dropReady = dragged !== null && takesMatches(table);
  return (
    <li
      className={`admin-floor-card ${state === 'playing' ? 'admin-floor-live' : ''} ${dropReady ? 'admin-drop-ready' : ''}`}
      aria-label={t('card.label', { label: table.label })}
      onDragOver={(event) => {
        if (dropReady) event.preventDefault();
      }}
      onDrop={(event) => {
        event.preventDefault();
        const id = draggedId(event, dragged);
        onDrag(null);
        if (id && takesMatches(table)) changer.send(placeRequest(tables, id, table.id));
      }}
    >
      <header>
        <span className="admin-floor-table">{table.label}</span>
        <span className={`admin-floor-status ${STATUS_CLASS[state]}`}>
          <i />
          {t(`card.status.${state}`)}
        </span>
      </header>
      {current ? (
        <>
          <Players a={current.playerA} b={current.playerB} match={current} />
          <div className="admin-floor-score">
            {t('card.sets', { a: current.sets[0] ?? 0, b: current.sets[1] ?? 0 })}
            <span>
              {t('card.set', {
                number: current.setIndex + 1,
                a: current.points[0] ?? 0,
                b: current.points[1] ?? 0,
              })}
            </span>
          </div>
        </>
      ) : state === 'out' ? (
        <div className="admin-floor-empty is-out">
          <Ban aria-hidden="true" />
          <span>{t('card.out')}</span>
        </div>
      ) : next ? (
        <>
          <Players a={next.playerA} b={next.playerB} />
          <div className="admin-floor-score">
            <span className="admin-floor-start">
              {t('card.next')}
              {next.called && t('card.calledSuffix')}
            </span>
          </div>
        </>
      ) : (
        <div className="admin-floor-empty">
          <Table2 aria-hidden="true" />
          <span>{t('card.free')}</span>
        </div>
      )}
      {(table.groups ?? []).length > 0 && (
        <p className="admin-floor-groups">
          {t('groups.onCard', { names: (table.groups ?? []).map((group) => groupText(t, group)).join(', ') })}
        </p>
      )}
      {current && <MatchTakeoverControl match={current} label={table.label} />}
      <TableServiceControl table={table} />
    </li>
  );
}
