import { useState } from 'react';
import { ArrowDown, ArrowDownUp, ArrowUp, CircleAlert, GripVertical, Shuffle, Table2 } from 'lucide-react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { EmptyState, PanelHeading } from '../admin/shared';
import type { BoardTable } from './board-api';
import { DRAG_TYPE, draggedId, placeRequest, queueEntries, stepRequest, swapRequest, takesMatches, type QueueEntry } from './queue-model';
import type { QueueChanger } from './useQueueChange';
import { MatchPlayers } from './MatchPlayers';
import { matchNamesText } from './match-names';

/**
 * The queue panel of the board (TAB-006 AC3 with TAB-004 AC1), ported from the prototype's `ControlView` queue
 * (`admin-queue-panel`, `admin-queue-row`, its table `select` and `admin-icon-button`). Composed (ADR 0015) where the
 * prototype has no design: dragging a row (the groups screen's `GripVertical` drag and `admin-drop-ready`) onto
 * another row or a table card, up and down buttons for reordering in a table's queue, and a swap bar from the
 * prototype's seed swap (`admin-seed-swap`: two selects, `ArrowDownUp`, a `Shuffle` button). A refusal is shown above
 * the list, translated by its code.
 */
export function QueuePanel({
  tables,
  changer,
  dragged,
  onDrag,
}: {
  tables: readonly BoardTable[];
  changer: QueueChanger;
  dragged: string | null;
  onDrag: (matchId: string | null) => void;
}) {
  const { t } = useTranslation('control-room');
  const rows = queueEntries(tables);
  const busy = changer.pending;

  return (
    <section className="admin-panel admin-queue-panel">
      <PanelHeading
        eyebrow={t('queue.eyebrow')}
        title={t('queue.title')}
        action={<span className="admin-muted-count">{busy ? t('move.saving') : t('queue.action')}</span>}
      />
      {changer.failure && (
        <p className="admin-form-error admin-queue-error" role="alert">
          <CircleAlert aria-hidden="true" />
          {changer.failure}
        </p>
      )}
      {rows.length === 0 ? (
        <EmptyState icon={<Table2 />} title={t('queue.empty.title')} detail={t('queue.empty.detail')} />
      ) : (
        <>
          <ol className="admin-queue-list" aria-label={t('queue.list')} aria-busy={busy}>
            {rows.map((entry) => (
              <QueueRow key={entry.item.matchId} entry={entry} tables={tables} changer={changer} dragged={dragged} onDrag={onDrag} />
            ))}
          </ol>
          {rows.length > 1 && <SwapBar tables={tables} rows={rows} changer={changer} />}
          <div className="admin-info-strip">
            <GripVertical aria-hidden="true" />
            <span>{t('move.hint')}</span>
          </div>
        </>
      )}
    </section>
  );
}

/** The match for the controls' screen-reader labels: the real names. */
function matchText(t: TFunction<'control-room'>, entry: QueueEntry) {
  const unknown = t('card.unknownPlayer');
  return t('move.match', { a: entry.item.playerA ?? unknown, b: entry.item.playerB ?? unknown });
}

function QueueRow({
  entry,
  tables,
  changer,
  dragged,
  onDrag,
}: {
  entry: QueueEntry;
  tables: readonly BoardTable[];
  changer: QueueChanger;
  dragged: string | null;
  onDrag: (matchId: string | null) => void;
}) {
  const { t } = useTranslation('control-room');
  const { table, item, index } = entry;
  const busy = changer.pending;
  const match = matchText(t, entry);
  const dropReady = dragged !== null && dragged !== item.matchId && takesMatches(table);

  return (
    <li
      className={`admin-queue-row ${dropReady ? 'admin-drop-ready' : ''} ${dragged === item.matchId ? 'is-dragging' : ''}`}
      draggable={!busy}
      onDragStart={(event) => {
        event.dataTransfer?.setData(DRAG_TYPE, item.matchId);
        if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
        onDrag(item.matchId);
      }}
      onDragEnd={() => onDrag(null)}
      onDragOver={(event) => {
        if (dropReady) event.preventDefault();
      }}
      onDrop={(event) => {
        event.preventDefault();
        const id = draggedId(event, dragged);
        onDrag(null);
        if (id && id !== item.matchId) changer.send(placeRequest(tables, id, table.id, index));
      }}
    >
      <GripVertical className="admin-queue-grip" aria-hidden="true" />
      <span className="admin-queue-index">{String(item.position).padStart(2, '0')}</span>
      <div className="admin-queue-match">
        <strong>
          <MatchPlayers match={item} />
        </strong>
        <span>
          {t('queue.table', { label: table.label })}
          {item.called && t('queue.calledSuffix')}
        </span>
      </div>
      <div className="admin-queue-actions">
        <label>
          <span className="sr-only">{t('move.tableLabel', { match })}</span>
          <select
            value={table.id}
            disabled={busy}
            onChange={(event) => changer.send(placeRequest(tables, item.matchId, event.target.value))}
          >
            {tables.map((option) => (
              <option key={option.id} value={option.id} disabled={option.id !== table.id && !takesMatches(option)}>
                {takesMatches(option) ? t('move.tableOption', { label: option.label }) : t('move.tableOptionOut', { label: option.label })}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="admin-icon-button"
          aria-label={t('move.up', { match })}
          disabled={busy || index === 0}
          onClick={() => changer.send(stepRequest(tables, item.matchId, -1))}
        >
          <ArrowUp aria-hidden="true" />
        </button>
        <button
          type="button"
          className="admin-icon-button"
          aria-label={t('move.down', { match })}
          disabled={busy || index === table.queue.length - 1}
          onClick={() => changer.send(stepRequest(tables, item.matchId, 1))}
        >
          <ArrowDown aria-hidden="true" />
        </button>
      </div>
    </li>
  );
}

function SwapBar({ tables, rows, changer }: { tables: readonly BoardTable[]; rows: QueueEntry[]; changer: QueueChanger }) {
  const { t } = useTranslation('control-room');
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  const known = (id: string) => rows.some((row) => row.item.matchId === id);
  const a = known(first) ? first : '';
  const b = known(second) ? second : '';
  const request = a && b ? swapRequest(tables, a, b) : null;
  const option = (row: QueueEntry) => (
    <option key={row.item.matchId} value={row.item.matchId}>
      {t('move.swap.option', { match: t('move.match', matchNamesText(row.item, t('card.unknownPlayer'))), label: row.table.label })}
    </option>
  );

  return (
    <form
      className="admin-seed-swap"
      onSubmit={(event) => {
        event.preventDefault();
        if (!request) return;
        changer.send(request);
        setFirst('');
        setSecond('');
      }}
    >
      <div>
        <strong>{t('move.swap.title')}</strong>
        <span>{t('move.swap.detail')}</span>
      </div>
      <label>
        <span className="sr-only">{t('move.swap.first')}</span>
        <select value={a} onChange={(event) => setFirst(event.target.value)} disabled={changer.pending}>
          <option value="">{t('move.swap.pick')}</option>
          {rows.map(option)}
        </select>
      </label>
      <ArrowDownUp aria-hidden="true" />
      <label>
        <span className="sr-only">{t('move.swap.second')}</span>
        <select value={b} onChange={(event) => setSecond(event.target.value)} disabled={changer.pending}>
          <option value="">{t('move.swap.pick')}</option>
          {rows.filter((row) => row.item.matchId !== a).map(option)}
        </select>
      </label>
      <button type="submit" className="admin-small-primary" disabled={!request || changer.pending}>
        <Shuffle aria-hidden="true" />
        {t('move.swap.submit')}
      </button>
    </form>
  );
}
