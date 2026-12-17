import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { RpcError, RpcNetworkError, isNoAnswer, randomRequestId } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';
import { adminRequest } from '../admin/admin-api';
import { EmptyState, PanelHeading } from '../admin/shared';
import { createTable, deleteTable, fetchTables, renameTable, tablesKey } from './tables-api';
import { TableRemoveDialog } from './TableRemoveDialog';
import {
  canAddTable,
  canRemoveTable,
  checkLabel,
  keepOrder,
  missingTables,
  sameLabelElsewhere,
  sortTables,
  MAX_TABLES,
  MIN_TABLES,
  type TableRow,
} from './tables-model';

type Operation =
  | { kind: 'add'; label: string; requestId: string }
  | { kind: 'rename'; id: string; label: string; requestId: string }
  | { kind: 'remove'; id: string; label: string; requestId: string };
type Notice = { tone: 'status' | 'error'; text: string } | null;
/** A request whose answer is not known: its id is kept only for an untouched retry (same field, same text). */
interface Pending {
  id: string;
  label: string;
  requestId: string;
}
/** What a failed answer means: the text, whether the request id is kept for a retry, and whether the table is gone. */
interface Failure {
  text: string;
  keepId: boolean;
  gone: boolean;
}

const withoutKey = <V,>(record: Record<string, V>, key: string): Record<string, V> => {
  if (!(key in record)) return record;
  const next = { ...record };
  delete next[key];
  return next;
};

/** The list with one row replaced by its id, or the row added at the end when it is new (a replayed add is not a second table). */
function upsert(list: TableRow[], row: TableRow): TableRow[] {
  return list.some((r) => r.id === row.id) ? list.map((r) => (r.id === row.id ? row : r)) : [...list, row];
}

/**
 * The tables of the event (TAB-001 item 1), ported from the prototype's "POČET STOLOV" setting, which only had a count:
 * here each table has its own editable label, and the admin adds and removes them one by one.
 *
 * - From 0 to 3 tables the event is not ready, and the panel says how many are still missing; adding one at a time is
 *   allowed below the maximum of 10. Removing is not allowed at 4 tables or fewer. A disabled button always has its reason
 *   as text.
 * - The panel owns the request id of each operation. An untouched retry (same field, same text, after no answer, or a
 *   request that is still running, or a gateway failure) sends the same id, so the server answers the stored result; an
 *   edited field, a settled operation, a refusal, a conflict or a rate limit gets a new id.
 * - A rename is kept in the row as typed (drafts are keyed by table id): a background refetch, a refused save, or the add
 *   or removal of another table does not lose it.
 * - A label that another table already has is warned about before saving; the server accepts it.
 * - Rows keep their order while someone is typing; a draft counts only while its table is listed and its text differs.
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

  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [rowError, setRowError] = useState<Record<string, string>>({});
  const [renameKeys, setRenameKeys] = useState<Record<string, Pending>>({});
  const [addText, setAddText] = useState('');
  const [addError, setAddError] = useState<string | null>(null);
  const [addKey, setAddKey] = useState<Pending | null>(null);
  const [removing, setRemoving] = useState<TableRow | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [removeKey, setRemoveKey] = useState<Pending | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const addRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (notice) noticeRef.current?.focus();
  }, [notice]);

  // A draft counts only while its table is still listed and its text differs from the saved label (a vanished table
  // must not keep the order frozen).
  const editing = rows.some((r) => drafts[r.id] !== undefined && drafts[r.id] !== r.label) || addText.trim() !== '' || removing !== null;
  const [frozen, setFrozen] = useState<string[] | null>(null);
  if (editing && frozen === null) setFrozen(sortTables(rows).map((r) => r.id));
  if (!editing && frozen !== null) setFrozen(null);
  const ordered = frozen !== null ? keepOrder(rows, frozen) : sortTables(rows);

  const addEnabled = canAddTable(count) || addKey !== null;

  function focusAfterRemove(rowId: string | null) {
    setTimeout(() => {
      const back = rowId ? (document.getElementById(`tables-remove-${rowId}`) as HTMLButtonElement | null) : null;
      if (back && !back.disabled) {
        back.focus();
      } else if (addRef.current && !addRef.current.disabled) {
        addRef.current.focus();
      } else {
        panelRef.current?.focus();
      }
    });
  }

  /** What a failed answer means on this screen. The rate limit and the conflict are refusals, not "may have been saved". */
  function failureOf(error: unknown, kind: Operation['kind']): Failure {
    if (error instanceof RpcError && error.status === 429) {
      return { text: t('setup.tables.refused.rateLimited', { count: Math.max(1, Math.ceil(error.retryAfter ?? 1)) }), keepId: false, gone: false };
    }
    if (error instanceof RpcError && error.code === 'CONFLICT') {
      return { text: t('setup.tables.refused.conflict'), keepId: false, gone: false };
    }
    if (error instanceof RpcError && error.code === 'REQUEST_IN_PROGRESS') {
      return { text: t('setup.tables.refused.inProgress'), keepId: true, gone: false };
    }
    if (isNoAnswer(error) || error instanceof RpcNetworkError || (error instanceof RpcError && error.status >= 520)) {
      return { text: t('setup.tables.refused.noAnswer'), keepId: true, gone: false };
    }
    if (error instanceof RpcError) {
      if (error.status === 401) return { text: t('setup.tables.refused.session'), keepId: false, gone: false };
      if (error.code === 'NOT_FOUND') return { text: t('setup.tables.refused.gone'), keepId: false, gone: true };
      if (error.code === 'MATCH_LOCKED') return { text: t('setup.tables.refused.matchLocked'), keepId: false, gone: false };
      if (error.code === 'VALIDATION_ERROR' && error.field === 'tableCount') {
        return { text: kind === 'add' ? t('setup.tables.refused.limitMax') : t('setup.tables.refused.limitMin'), keepId: false, gone: false };
      }
      if (error.code === 'VALIDATION_ERROR' && error.field === 'label') {
        return { text: t('setup.tables.validation.labelRequired'), keepId: false, gone: false };
      }
      return { text: translateErrorCode(error.code), keepId: false, gone: false };
    }
    return { text: t('setup.error.network'), keepId: false, gone: false };
  }

  const mutation = useMutation({
    mutationFn: (op: Operation) =>
      adminRequest(queryClient, async () => {
        if (op.kind === 'add') return createTable(op.label, op.requestId);
        if (op.kind === 'rename') return renameTable(op.id, op.label, op.requestId);
        await deleteTable(op.id, op.requestId);
        return null;
      }),
    onSuccess: (result, op) => {
      if (op.kind === 'add') {
        setAddKey(null);
        setAddText('');
        setAddError(null);
        setNotice({ tone: 'status', text: t('setup.tables.added', { label: op.label }) });
        if (result) queryClient.setQueryData<TableRow[]>(tablesKey, (list) => upsert(list ?? [], result));
      } else if (op.kind === 'rename') {
        setRenameKeys((k) => withoutKey(k, op.id));
        setDrafts((d) => withoutKey(d, op.id));
        setRowError((e) => withoutKey(e, op.id));
        setNotice({ tone: 'status', text: t('setup.tables.renamed', { label: op.label }) });
        if (result) queryClient.setQueryData<TableRow[]>(tablesKey, (list) => (list ?? []).map((r) => (r.id === op.id ? result : r)));
      } else {
        setRemoveKey(null);
        setDrafts((d) => withoutKey(d, op.id));
        setRemoving(null);
        setRemoveError(null);
        setNotice({ tone: 'status', text: t('setup.tables.removed', { label: op.label }) });
        queryClient.setQueryData<TableRow[]>(tablesKey, (list) => (list ?? []).filter((r) => r.id !== op.id));
        focusAfterRemove(op.id);
      }
      void queryClient.invalidateQueries({ queryKey: tablesKey });
    },
    onError: (error, op) => {
      // The answer may have been lost after a save, or another admin may have changed the list: read it again.
      void queryClient.invalidateQueries({ queryKey: tablesKey });
      const failure = failureOf(error, op.kind);
      const kept: Pending = { id: op.kind === 'add' ? '' : op.id, label: op.label, requestId: op.requestId };
      if (op.kind === 'add') {
        setAddKey(failure.keepId ? kept : null);
        setAddError(failure.text);
        return;
      }
      if (op.kind === 'rename') {
        setRenameKeys((k) => (failure.keepId ? { ...k, [op.id]: kept } : withoutKey(k, op.id)));
        if (failure.gone) {
          // The row leaves the list on the refetch: the message goes to the screen, not to the row that is gone.
          setDrafts((d) => withoutKey(d, op.id));
          setRowError((e) => withoutKey(e, op.id));
          setNotice({ tone: 'error', text: failure.text });
        } else {
          setRowError((e) => ({ ...e, [op.id]: failure.text }));
        }
        return;
      }
      setRemoveKey(failure.keepId ? kept : null);
      if (failure.gone) setDrafts((d) => withoutKey(d, op.id));
      if (failure.keepId) {
        // No answer: the dialog stays open, so the same request (same id) can be sent again.
        setRemoveError(failure.text);
        return;
      }
      setRemoving(null);
      setRemoveError(null);
      setNotice({ tone: 'error', text: failure.text });
      focusAfterRemove(op.id);
    },
  });
  const busyNow = mutation.isPending;

  function typedRename(row: TableRow, value: string) {
    setDrafts((d) => ({ ...d, [row.id]: value }));
    setRowError((e) => withoutKey(e, row.id));
    setRenameKeys((k) => withoutKey(k, row.id));
  }

  function saveRename(event: FormEvent<HTMLFormElement>, row: TableRow) {
    event.preventDefault();
    if (busyNow) return;
    const typed = drafts[row.id] ?? row.label;
    const { label, problem } = checkLabel(typed);
    if (problem) {
      setRowError((e) => ({ ...e, [row.id]: t(`setup.tables.validation.${problem}`) }));
      document.getElementById(`tables-label-${row.id}`)?.focus();
      return;
    }
    if (label === row.label) {
      setDrafts((d) => withoutKey(d, row.id));
      setRowError((e) => withoutKey(e, row.id));
      setRenameKeys((k) => withoutKey(k, row.id));
      setNotice({ tone: 'status', text: t('setup.tables.unchanged') });
      return;
    }
    setNotice(null);
    const kept = renameKeys[row.id];
    const requestId = kept && kept.label === label ? kept.requestId : randomRequestId();
    setRenameKeys((k) => ({ ...k, [row.id]: { id: row.id, label, requestId } }));
    mutation.mutate({ kind: 'rename', id: row.id, label, requestId });
  }

  function addTable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busyNow || !addEnabled) return;
    const { label, problem } = checkLabel(addText);
    if (problem) {
      setAddError(t(`setup.tables.validation.${problem}`));
      addRef.current?.focus();
      return;
    }
    setNotice(null);
    // An unanswered add keeps its id while the field is untouched; at 10 tables it is still sent, and the server replays it.
    const requestId = addKey && addKey.label === label ? addKey.requestId : randomRequestId();
    setAddKey({ id: '', label, requestId });
    mutation.mutate({ kind: 'add', label, requestId });
  }

  function confirmRemove() {
    if (!removing || busyNow) return;
    setRemoveError(null);
    const requestId = removeKey && removeKey.id === removing.id ? removeKey.requestId : randomRequestId();
    setRemoveKey({ id: removing.id, label: removing.label, requestId });
    mutation.mutate({ kind: 'remove', id: removing.id, label: removing.label, requestId });
  }

  function closeRemove() {
    const row = removing;
    setRemoving(null);
    setRemoveError(null);
    setRemoveKey(null);
    focusAfterRemove(row ? row.id : null);
  }

  const missing = missingTables(count);
  const removeAllowed = canRemoveTable(count);
  const addDuplicate = sameLabelElsewhere(rows, addText);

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
    <section ref={panelRef} tabIndex={-1} className="admin-panel admin-tables" aria-label={t('setup.tables.title')}>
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
          <p className="admin-tables-count">{t('setup.tables.count', { count })}</p>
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
          <ul className="admin-tables-list" aria-label={t('setup.tables.listLabel')}>
            {ordered.map((row) => {
              const value = drafts[row.id] ?? row.label;
              const { problem } = checkLabel(value);
              const duplicate = !problem && sameLabelElsewhere(rows, value, row.id);
              const describedBy = [rowError[row.id] ? `tables-row-error-${row.id}` : null, duplicate ? `tables-dup-${row.id}` : null]
                .filter(Boolean)
                .join(' ');
              return (
                <li key={row.id} className="admin-tables-row">
                  <form className="admin-tables-rename" onSubmit={(event) => saveRename(event, row)} noValidate>
                    <label className="admin-field">
                      {t('setup.tables.label')}
                      <input
                        id={`tables-label-${row.id}`}
                        name="label"
                        value={value}
                        readOnly={busyNow}
                        onChange={(event) => typedRename(row, event.target.value)}
                        aria-invalid={rowError[row.id] ? true : undefined}
                        aria-describedby={describedBy || undefined}
                      />
                    </label>
                    <button className="admin-secondary-button" type="submit" disabled={busyNow}>
                      {t('setup.tables.rename')}
                    </button>
                  </form>
                  {row.status !== 'free' && <p className="admin-tables-status">{t(`setup.tables.status.${row.status}`)}</p>}
                  {rowError[row.id] && (
                    <p id={`tables-row-error-${row.id}`} className="admin-field-error" role="alert">
                      {rowError[row.id]}
                    </p>
                  )}
                  {duplicate && (
                    <p id={`tables-dup-${row.id}`} className="admin-field-hint" role="status">
                      {t('setup.tables.duplicate')}
                    </p>
                  )}
                  <button
                    id={`tables-remove-${row.id}`}
                    className="admin-secondary-button"
                    type="button"
                    disabled={busyNow || !removeAllowed}
                    aria-label={t('setup.tables.removeNamed', { label: row.label })}
                    aria-describedby={removeAllowed ? undefined : 'tables-limit-min'}
                    onClick={() => {
                      setRemoveError(null);
                      setRemoving(row);
                    }}
                  >
                    {t('setup.tables.remove')}
                  </button>
                </li>
              );
            })}
          </ul>
          {!removeAllowed && (
            <p id="tables-limit-min" className="admin-field-hint">
              {t('setup.tables.limitMin', { min: MIN_TABLES })}
            </p>
          )}
          <form className="admin-tables-add" onSubmit={addTable} noValidate>
            <label className="admin-field">
              {t('setup.tables.newLabel')}
              <input
                ref={addRef}
                id="tables-new-label"
                name="newLabel"
                value={addText}
                readOnly={busyNow}
                disabled={!addEnabled}
                onChange={(event) => {
                  setAddText(event.target.value);
                  setAddError(null);
                  setAddKey(null);
                }}
                aria-invalid={addError ? true : undefined}
                aria-describedby={
                  [addError ? 'tables-add-error' : null, addDuplicate ? 'tables-add-dup' : null, !addEnabled ? 'tables-limit-max' : null]
                    .filter(Boolean)
                    .join(' ') || undefined
                }
              />
            </label>
            {addDuplicate && (
              <p id="tables-add-dup" className="admin-field-hint" role="status">
                {t('setup.tables.duplicate')}
              </p>
            )}
            {!addEnabled && (
              <p id="tables-limit-max" className="admin-field-hint">
                {t('setup.tables.limitMax', { max: MAX_TABLES })}
              </p>
            )}
            {addError && (
              <p id="tables-add-error" className="admin-field-error" role="alert">
                {addError}
              </p>
            )}
            <button className="admin-primary-button" type="submit" disabled={busyNow || !addEnabled}>
              <Plus aria-hidden="true" />
              {t('setup.tables.add')}
            </button>
          </form>
        </>
      )}
      {removing && <TableRemoveDialog table={removing} busy={busyNow} failure={removeError} onCancel={closeRemove} onConfirm={confirmRemove} />}
      {notice && (
        <p
          ref={noticeRef}
          tabIndex={-1}
          className={notice.tone === 'status' ? 'admin-notice' : 'admin-notice admin-notice-error'}
          role={notice.tone === 'status' ? 'status' : 'alert'}
        >
          {notice.text}
        </p>
      )}
    </section>
  );
}
