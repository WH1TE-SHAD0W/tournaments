import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { RpcError, RpcNetworkError, isUnanswered, randomRequestId } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';
import { adminRequest } from '../admin/admin-api';
import { EmptyState, PanelHeading } from '../admin/shared';
import { OffReason } from '../divisions/OffReason';
import { boardKey, fetchBoard } from '../control-room/board-api';
import { createTable, deleteTable, fetchTables, tablesKey } from './tables-api';
import {
  addOffReason,
  busyTableIds,
  missingTables,
  pickerOf,
  removeOffReason,
  MAX_TABLES,
  MIN_TABLES,
  type TableRow,
} from './tables-model';

type Operation =
  | { kind: 'add'; key: string; label: string; requestId: string }
  | { kind: 'remove'; key: string; id: string; label: string; requestId: string };
/** An operation before its request id is chosen (one per member of the union). */
type Unsent = Operation extends infer O ? (O extends Operation ? Omit<O, 'requestId'> : never) : never;
type Notice = { tone: 'status' | 'error'; text: string } | null;
/** An operation whose answer is not known: a press of the same button sends the same request id again. */
interface Pending {
  key: string;
  requestId: string;
}

/** The list with one row replaced by its id, or the row added at the end when it is new (a replayed add is not a second table). */
function upsert(list: TableRow[], row: TableRow): TableRow[] {
  return list.some((r) => r.id === row.id) ? list.map((r) => (r.id === row.id ? row : r)) : [...list, row];
}

/**
 * The tables of the event (TAB-001 item 1, owner request 19 Dec 2026): a row of square number buttons 1..MAX_TABLES. A
 * selected button (the orange primary style, `aria-pressed`) is table "k"; pressing an unselected one adds table "k",
 * pressing a selected one removes it. The count line counts the tables. Tables are not renamed.
 *
 * - A button that cannot be pressed (the minimum of 2, the maximum, or a table with matches waiting or playing, read from
 *   the control room board) is `aria-disabled`, keeps focus and hover, and says why in the bubble of `OffReason`.
 * - A table whose label is not a number 1..MAX_TABLES (or a second table with the same number) is an extra outline
 *   button after the numbers, with its label; it removes that table under the same rules and never renames it
 *   (TAB-001 item 1 Default). The count line counts every table, these included, as the server does.
 * - A table out of service has a dashed edge, explained by a line under the buttons.
 * - The panel owns the request id of each operation: a press of the same button after no answer (or after
 *   REQUEST_IN_PROGRESS from another tab) sends the same id, so the server answers the stored result; a settled operation, a refusal, a conflict or a rate limit gets a new one.
 * - Removing has no dialog: a table that is removed can be added again with one press, and one with matches is refused.
 */
export function TablesPanel() {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: tablesKey,
    queryFn: () => adminRequest(queryClient, fetchTables),
    // The app's default stale time would keep an old list on mount: this list is read again each time the screen opens.
    staleTime: 0,
    retry: false,
  });
  const rows: TableRow[] = useMemo(() => query.data ?? [], [query.data]);
  const count = rows.length;
  const { slots, others } = useMemo(() => pickerOf(rows), [rows]);

  // Which tables have matches waiting or playing: the control room board's queues (TAB-006). Without it (not read yet,
  // or the read failed) a table looks removable and the server's refusal says why.
  const board = useQuery({ queryKey: boardKey(), queryFn: () => adminRequest(queryClient, fetchBoard), staleTime: 0, retry: false });
  const busy = useMemo(() => busyTableIds(board.data ?? []), [board.data]);

  const [pending, setPending] = useState<Pending | null>(null);
  const [notice, setNotice] = useState<Notice>(null);

  /** What a failed answer means: the text, whether the request id is kept for a retry, and a table the server keeps. */
  function failureOf(error: unknown, op: Operation): { text: string; keepId: boolean } {
    if (error instanceof RpcError && error.status === 429) {
      return { text: t('setup.tables.refused.rateLimited', { count: Math.max(1, Math.ceil(error.retryAfter ?? 1)) }), keepId: false };
    }
    if (error instanceof RpcError && error.code === 'CONFLICT') return { text: t('setup.tables.refused.conflict'), keepId: false };
    if (error instanceof RpcError && error.code === 'REQUEST_IN_PROGRESS') return { text: t('setup.tables.refused.inProgress'), keepId: true };
    if (isUnanswered(error) || error instanceof RpcNetworkError) return { text: t('setup.tables.refused.noAnswer'), keepId: true };
    if (error instanceof RpcError) {
      if (error.status === 401) return { text: t('setup.tables.refused.session'), keepId: false };
      if (error.code === 'NOT_FOUND') return { text: t('setup.tables.refused.gone'), keepId: false };
      if (error.code === 'MATCH_LOCKED' && op.kind === 'remove') {
        return { text: t('setup.tables.refused.matchLocked', { label: op.label }), keepId: false };
      }
      if (error.code === 'VALIDATION_ERROR' && error.field === 'tableCount') {
        return op.kind === 'add'
          ? { text: t('setup.tables.refused.limitMax', { max: MAX_TABLES }), keepId: false }
          : { text: t('setup.tables.refused.limitMin', { count: MIN_TABLES }), keepId: false };
      }
      return { text: translateErrorCode(error.code), keepId: false };
    }
    return { text: t('setup.error.network'), keepId: false };
  }

  const mutation = useMutation({
    mutationFn: (op: Operation) =>
      adminRequest(queryClient, async () => {
        if (op.kind === 'add') return createTable(op.label, op.requestId);
        await deleteTable(op.id, op.requestId);
        return null;
      }),
    onSuccess: (result, op) => {
      setPending(null);
      if (op.kind === 'add') {
        setNotice({ tone: 'status', text: t('setup.tables.added', { label: op.label }) });
        if (result) queryClient.setQueryData<TableRow[]>(tablesKey, (list) => upsert(list ?? [], result));
      } else {
        setNotice({ tone: 'status', text: t('setup.tables.removed', { label: op.label }) });
        queryClient.setQueryData<TableRow[]>(tablesKey, (list) => (list ?? []).filter((r) => r.id !== op.id));
      }
      void queryClient.invalidateQueries({ queryKey: tablesKey });
      void queryClient.invalidateQueries({ queryKey: boardKey() });
    },
    onError: (error, op) => {
      const failure = failureOf(error, op);
      setPending(failure.keepId ? { key: op.key, requestId: op.requestId } : null);
      setNotice({ tone: 'error', text: failure.text });
      // The answer may have been lost after a save, or another admin may have changed the list: read it again.
      void queryClient.invalidateQueries({ queryKey: tablesKey });
      void queryClient.invalidateQueries({ queryKey: boardKey() });
    },
  });
  const busyNow = mutation.isPending;

  function send(op: Unsent) {
    if (busyNow) return;
    const requestId = pending && pending.key === op.key ? pending.requestId : randomRequestId();
    setPending({ key: op.key, requestId });
    setNotice(null);
    mutation.mutate({ ...op, requestId } as Operation);
  }

  /**
   * One button. A number button is a toggle: selected (`aria-pressed`, the orange primary style) when its table exists.
   * An extra table (a label that is not a number 1..MAX_TABLES) is an outline button that removes it, named for that.
   */
  function pickerButton(key: string, label: string, table: TableRow | null, extra = false) {
    const reason = table ? removeOffReason(table, count, busy) : addOffReason(count);
    const tipId = `tables-off-${key}`;
    const off = reason !== null;
    const running = busyNow && pending?.key === (table ? `remove:${table.id}` : `add:${label}`);
    const out = table?.status === 'out_of_service';
    const name = extra ? t('setup.tables.removeOther', { label }) : t(out ? 'setup.tables.pickOut' : 'setup.tables.pick', { label });
    return (
      <li key={key} className="admin-table-pick-item">
        <OffReason tipId={tipId} reason={reason ? t(`setup.tables.off.${reason}`, { count: MIN_TABLES, max: MAX_TABLES }) : null}>
          <button
            type="button"
            className={[table && !extra ? 'admin-primary-button' : 'admin-secondary-button', 'admin-table-pick', extra ? 'admin-table-pick-extra' : '']
              .filter(Boolean)
              .join(' ')}
            data-out={out || undefined}
            aria-pressed={extra ? undefined : table !== null}
            aria-label={name}
            aria-disabled={off || undefined}
            aria-describedby={off ? tipId : undefined}
            aria-busy={running || undefined}
            onClick={() => {
              if (off || busyNow) return;
              if (table) send({ kind: 'remove', key: `remove:${table.id}`, id: table.id, label: table.label });
              else send({ kind: 'add', key: `add:${label}`, label });
            }}
          >
            {label}
          </button>
        </OffReason>
      </li>
    );
  }

  const missing = missingTables(count);

  if (query.isPending) {
    return (
      <section className="admin-panel admin-tables" aria-label={t('setup.tables.title')}>
        <p className="admin-loading" role="status" aria-busy="true">
          {t('setup.tables.loading')}
        </p>
      </section>
    );
  }

  return (
    <section className="admin-panel admin-tables" aria-label={t('setup.tables.title')}>
      <PanelHeading eyebrow={t('setup.tables.eyebrow')} title={t('setup.tables.title')} />
      {query.isError && query.data === undefined ? (
        <div className="admin-load-error">
          <EmptyState title={t('setup.tables.loadError.title')} detail={t('setup.tables.loadError.detail')} />
          <button className="admin-secondary-button" type="button" onClick={() => void query.refetch()}>
            <RefreshCw aria-hidden="true" />
            {t('setup.refresh')}
          </button>
        </div>
      ) : (
        <>
          <p className="admin-tables-count" id="tables-count">
            {t('setup.tables.count', { count })}
          </p>
          {missing > 0 && (
            <p className="admin-notice admin-notice-warning" role="status">
              {t('setup.tables.notReady', { count: missing })}
            </p>
          )}
          {query.isError && (
            <p className="admin-notice admin-notice-stale" role="alert">
              {t('setup.tables.refreshFailed')}
            </p>
          )}
          <p className="admin-field-hint" id="tables-hint">
            {t('setup.tables.hint', { min: MIN_TABLES, max: MAX_TABLES })}
          </p>
          <ul className="admin-table-picker" aria-label={t('setup.tables.listLabel')} aria-describedby="tables-count tables-hint">
            {slots.map((slot) => pickerButton(`n${slot.n}`, String(slot.n), slot.table))}
          </ul>
          {rows.some((r) => r.status === 'out_of_service') && <p className="admin-field-hint">{t('setup.tables.outHint')}</p>}
          {others.length > 0 && (
            <>
              <p className="admin-field-hint" id="tables-others-hint">
                {t('setup.tables.othersHint', { max: MAX_TABLES })}
              </p>
              <ul className="admin-table-picker" aria-label={t('setup.tables.othersLabel')} aria-describedby="tables-others-hint">
                {others.map((row) => pickerButton(`x${row.id}`, row.label, row, true))}
              </ul>
            </>
          )}
        </>
      )}
      {notice && (
        <p className={notice.tone === 'status' ? 'admin-notice' : 'admin-notice admin-notice-error'} role={notice.tone === 'status' ? 'status' : 'alert'}>
          {notice.text}
        </p>
      )}
    </section>
  );
}
