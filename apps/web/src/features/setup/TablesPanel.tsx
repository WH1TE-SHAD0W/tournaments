import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { RpcError, isNoAnswer } from '@/lib/rpc';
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

type Operation = { kind: 'add'; label: string } | { kind: 'rename'; id: string; label: string } | { kind: 'remove'; id: string; label: string };
type Notice = { tone: 'status' | 'error'; text: string } | null;

/**
 * An answer that does not say whether the change was saved: no answer, a request with the same id still running, a
 * conflict of ids, or a gateway failure. The text then says the change may be saved.
 */
function answerUnknown(error: unknown): boolean {
  if (isNoAnswer(error)) return true;
  if (!(error instanceof RpcError)) return false;
  return error.code === 'REQUEST_IN_PROGRESS' || error.code === 'CONFLICT' || error.status >= 520;
}

/**
 * The tables of the event (TAB-001 item 1), ported from the prototype's "POČET STOLOV" setting, which only had a count:
 * here each table has its own editable label, and the admin adds and removes them one by one.
 *
 * - From 0 to 3 tables the event is not ready, and the panel says how many are still missing; adding one at a time is
 *   always allowed below the maximum of 10. Removing is not allowed at 4 tables or fewer, and adding is not allowed at 10:
 *   the disabled buttons say why, in text.
 * - A rename is kept in the row as typed (drafts are keyed by table id): a background refetch, a refused save, or the add
 *   or removal of another table does not lose it. A lost answer is sent again with the same request (the client keeps the
 *   request id while the body is the same); a changed text is a new request.
 * - A label that another table already has is warned about before saving; the server accepts it.
 * - Rows keep their order while someone is typing: they are sorted by the saved label only when nothing is being edited.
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
  const [addText, setAddText] = useState('');
  const [addError, setAddError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<TableRow | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const addRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (notice) noticeRef.current?.focus();
  }, [notice]);

  // The order stays while anything is being typed or a removal is open: the rows keep the order they had when the edit
  // began (a new table goes to its natural place at the end). Otherwise they are sorted by the saved label.
  const editing = Object.keys(drafts).length > 0 || addText.trim() !== '' || removing !== null;
  const [frozen, setFrozen] = useState<string[] | null>(null);
  if (editing && frozen === null) setFrozen(sortTables(rows).map((r) => r.id));
  if (!editing && frozen !== null) setFrozen(null);
  const ordered = frozen !== null ? keepOrder(rows, frozen) : sortTables(rows);

  const mutation = useMutation({
    mutationFn: async (op: Operation) => {
      if (op.kind === 'add') return createTable(op.label);
      if (op.kind === 'rename') return renameTable(op.id, op.label);
      await deleteTable(op.id);
      return null;
    },
    onSuccess: (result, op) => {
      if (op.kind === 'add') {
        setAddText('');
        setAddError(null);
        setNotice({ tone: 'status', text: t('setup.tables.added', { label: op.label }) });
        if (result) queryClient.setQueryData<TableRow[]>(tablesKey, (list) => [...(list ?? []), result]);
      } else if (op.kind === 'rename') {
        setDrafts((d) => withoutKey(d, op.id));
        setRowError((e) => withoutKey(e, op.id));
        setNotice({ tone: 'status', text: t('setup.tables.renamed', { label: op.label }) });
        if (result) queryClient.setQueryData<TableRow[]>(tablesKey, (list) => (list ?? []).map((r) => (r.id === op.id ? result : r)));
      } else {
        setDrafts((d) => withoutKey(d, op.id));
        setRemoving(null);
        setRemoveError(null);
        setNotice({ tone: 'status', text: t('setup.tables.removed', { label: op.label }) });
        queryClient.setQueryData<TableRow[]>(tablesKey, (list) => (list ?? []).filter((r) => r.id !== op.id));
      }
      void queryClient.invalidateQueries({ queryKey: tablesKey });
    },
    onError: (error, op) => {
      // The answer may have been lost after a save, or another admin may have changed the list: read it again.
      void queryClient.invalidateQueries({ queryKey: tablesKey });
      const unknown = answerUnknown(error);
      const code = error instanceof RpcError ? error.code : undefined;
      const field = error instanceof RpcError ? error.field : undefined;
      const status = error instanceof RpcError ? error.status : undefined;
      let text: string;
      if (unknown) text = t('setup.tables.refused.noAnswer');
      else if (status === 401) text = t('setup.tables.refused.session');
      else if (code === 'NOT_FOUND') text = t('setup.tables.refused.gone');
      else if (code === 'MATCH_LOCKED') text = t('setup.tables.refused.matchLocked');
      else if (code === 'VALIDATION_ERROR' && field === 'tableCount')
        text = op.kind === 'add' ? t('setup.tables.refused.limitMax') : t('setup.tables.refused.limitMin');
      else if (code === 'VALIDATION_ERROR' && field === 'label') text = t('setup.tables.validation.labelRequired');
      else text = error instanceof RpcError && code ? translateErrorCode(code) : t('setup.error.network');

      if (op.kind === 'rename') {
        // A removed table's draft is no longer needed; any other rename keeps its text for the next try.
        if (code === 'NOT_FOUND') setDrafts((d) => withoutKey(d, op.id));
        setRowError((e) => ({ ...e, [op.id]: text }));
        return;
      }
      if (op.kind === 'add') {
        // The typed name stays in the field; the next try sends the same request if the answer was lost.
        setAddError(text);
        return;
      }
      if (unknown || status === 401) {
        // The dialog stays open: the same request sent again carries the same id, so the table goes once.
        setRemoveError(text);
        return;
      }
      setRemoving(null);
      setNotice({ tone: 'error', text });
    },
  });
  const busyNow = mutation.isPending;

  function typedRename(row: TableRow, value: string) {
    setDrafts((d) => ({ ...d, [row.id]: value }));
    setRowError((e) => withoutKey(e, row.id));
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
      setNotice({ tone: 'status', text: t('setup.tables.unchanged') });
      return;
    }
    setNotice(null);
    mutation.mutate({ kind: 'rename', id: row.id, label });
  }

  function addTable(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busyNow || !canAddTable(count)) return;
    const { label, problem } = checkLabel(addText);
    if (problem) {
      setAddError(t(`setup.tables.validation.${problem}`));
      addRef.current?.focus();
      return;
    }
    setNotice(null);
    mutation.mutate({ kind: 'add', label });
  }

  function confirmRemove() {
    if (!removing || busyNow) return;
    setRemoveError(null);
    mutation.mutate({ kind: 'remove', id: removing.id, label: removing.label });
  }

  function closeRemove() {
    const row = removing;
    setRemoving(null);
    setRemoveError(null);
    // The focus goes back to the row's remove button, or to the add field when the row is gone.
    requestAnimationFrame(() => {
      const back = row ? document.getElementById(`tables-remove-${row.id}`) : null;
      (back ?? addRef.current)?.focus();
    });
  }

  const missing = missingTables(count);
  const addAllowed = canAddTable(count);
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
    <section className="admin-panel admin-tables" aria-label={t('setup.tables.title')}>
      <PanelHeading eyebrow={t('setup.tables.eyebrow')} title={t('setup.tables.title')} />
      {query.isError && rows.length === 0 ? (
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
                        disabled={busyNow}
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
                disabled={busyNow || !addAllowed}
                onChange={(event) => {
                  setAddText(event.target.value);
                  setAddError(null);
                }}
                aria-invalid={addError ? true : undefined}
                aria-describedby={[addError ? 'tables-add-error' : null, addDuplicate ? 'tables-add-dup' : null, !addAllowed ? 'tables-limit-max' : null].filter(Boolean).join(' ') || undefined}
              />
            </label>
            {addDuplicate && (
              <p id="tables-add-dup" className="admin-field-hint" role="status">
                {t('setup.tables.duplicate')}
              </p>
            )}
            {!addAllowed && (
              <p id="tables-limit-max" className="admin-field-hint">
                {t('setup.tables.limitMax', { max: MAX_TABLES })}
              </p>
            )}
            {addError && (
              <p id="tables-add-error" className="admin-field-error" role="alert">
                {addError}
              </p>
            )}
            <button className="admin-primary-button" type="submit" disabled={busyNow || !addAllowed}>
              <Plus aria-hidden="true" />
              {t('setup.tables.add')}
            </button>
          </form>
        </>
      )}
      {removing && (
        <TableRemoveDialog table={removing} busy={busyNow} failure={removeError} onCancel={closeRemove} onConfirm={confirmRemove} />
      )}
      {notice && (
        <p ref={noticeRef} tabIndex={-1} className={notice.tone === 'status' ? 'admin-notice' : 'admin-notice admin-notice-error'} role={notice.tone === 'status' ? 'status' : 'alert'}>
          {notice.text}
        </p>
      )}
    </section>
  );
}

function withoutKey<V>(record: Record<string, V>, key: string): Record<string, V> {
  if (!(key in record)) return record;
  const next = { ...record };
  delete next[key];
  return next;
}
