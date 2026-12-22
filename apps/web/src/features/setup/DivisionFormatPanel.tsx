import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { RpcError, RpcNetworkError } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';
import { sortSlovak } from '@/lib/sort';
import { adminRequest } from '../admin/admin-api';
import { PanelHeading } from '../admin/shared';
import { divisionFormatsKey, fetchDivisionFormats, saveDivisionFormat, type DivisionFormatRecord } from './setup-api';
import { BestOfTable } from './BestOfTable';
import { useChoiceText, useFormatKeyLabel } from './format-labels';
import { PanelNotice } from './PanelNotice';
import { useKeepFocus, usePanelNotice } from './panel-notice';
import {
  FORMAT_KEYS,
  applyDivisionFormat,
  changedFormatKeys,
  divisionOwnFormat,
  effectiveFormat,
  tournamentFormat,
  type FormatChoice,
  type FormatKey,
} from './setup-model';

interface DivisionFormatPanelProps {
  /** The tournament's stored settings: the values a division without an override follows. */
  settings: Record<string, unknown>;
}

/**
 * The per-division best-of overrides (DIV-010 item 2). A division that is still in the pool stage shows the value its
 * matches get now and which values it sets itself, and can be edited. A division that has started shows no values
 * (its matches exist or will be made from the groups it already has) and cannot be changed: the server refuses it.
 *
 * Divisions have no version. Each save reads the division list again first; if the read fails nothing is sent. A value
 * another admin changed since the editor opened is not overwritten: the new value is shown and the admin's choice is kept.
 * The whole overrides value is sent as one, built from the list just read, so keys this screen does not show are kept.
 */
export function DivisionFormatPanel({ settings }: DivisionFormatPanelProps) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const labelOf = useFormatKeyLabel();
  const choiceText = useChoiceText();
  const query = useQuery({
    queryKey: divisionFormatsKey,
    queryFn: () => adminRequest(queryClient, fetchDivisionFormats),
    retry: false,
  });
  const divisions = sortSlovak(query.data ?? [], (division) => division.name);
  const [openId, setOpenId] = useState<string | null>(null);
  // `initial` is what the admin saw when the editor opened (or the value another admin set since); `typed` holds only the
  // values the admin changed.
  const [initial, setInitial] = useState<Record<FormatKey, FormatChoice> | null>(null);
  const [typed, setTyped] = useState<Partial<Record<FormatKey, FormatChoice>>>({});
  const [saving, setSaving] = useState(false);
  // The result belongs to one division: it shows in that division's row, or under the list when the division is gone.
  const [notice, setNotice] = usePanelNotice();
  const [noticeRow, setNoticeRow] = useState<string | null>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const returnFocus = useRef<string | null>(null);
  // The editor is open only while its division is listed and still in the pool stage; otherwise it is gone (and so is its state).
  const openDivision = divisions.find((division) => division.id === openId && division.stage === 'pool') ?? null;
  const editingId = openDivision !== null && initial !== null ? openDivision.id : null;
  const tournament = tournamentFormat(settings);

  // Focus: the first select when the editor opens; the edit button of the division when it closes.
  useEffect(() => {
    if (editingId !== null) {
      document.querySelector<HTMLButtonElement>(`#setup-division-${CSS.escape(editingId)} [aria-pressed="true"]`)?.focus();
      return;
    }
    if (returnFocus.current !== null) {
      document.getElementById(`setup-division-edit-${returnFocus.current}`)?.focus();
      returnFocus.current = null;
    }
  }, [editingId]);
  // After a refused save: the save button while the editor is still open, else the panel (a started division has no button).
  useKeepFocus(saving, saveRef, panelRef);

  function openEditor(division: DivisionFormatRecord) {
    setOpenId(division.id);
    setNoticeRow(division.id);
    setInitial(divisionOwnFormat(division.bestOfOverrides));
    setTyped({});
    setNotice(null);
  }

  function closeEditor(restoreTo: string | null) {
    returnFocus.current = restoreTo;
    setOpenId(null);
    setInitial(null);
    setTyped({});
  }

  /** The list read just before a save; a failure means nothing is sent. */
  function readDivisions() {
    return queryClient.fetchQuery({
      queryKey: divisionFormatsKey,
      queryFn: () => adminRequest(queryClient, fetchDivisionFormats),
      staleTime: 0,
    });
  }

  async function save(division: DivisionFormatRecord) {
    if (initial === null || saving) return;
    const keys = changedFormatKeys(initial, typed);
    if (keys.length === 0) {
      closeEditor(division.id);
      setNotice({ tone: 'status', text: t('setup.division.unchanged') });
      return;
    }
    const changes = Object.fromEntries(keys.map((key) => [key, typed[key]])) as Partial<Record<FormatKey, FormatChoice>>;
    setSaving(true);
    setNotice(null);
    try {
      let fresh: DivisionFormatRecord[];
      try {
        fresh = await readDivisions();
      } catch {
        setNotice({ tone: 'error', text: t('setup.division.notSavedRead') });
        return;
      }
      const current = fresh.find((row) => row.id === division.id);
      if (!current) {
        closeEditor(null);
        setNotice({ tone: 'error', text: t('setup.division.gone') });
        void queryClient.invalidateQueries({ queryKey: divisionFormatsKey });
        return;
      }
      if (current.stage !== 'pool') {
        closeEditor(null);
        setNotice({ tone: 'error', text: t('setup.division.locked') });
        void queryClient.invalidateQueries({ queryKey: divisionFormatsKey });
        return;
      }
      const freshOwn = divisionOwnFormat(current.bestOfOverrides);
      const moved = keys.filter((key) => freshOwn[key] !== initial[key]);
      if (moved.length > 0) {
        // Another admin changed a value this admin is changing: nothing is sent; the new values are shown, the typed one stays.
        setInitial(freshOwn);
        const items = moved.map((key) => `${labelOf(key)}: ${choiceText(freshOwn[key])}`).join(', ');
        setNotice({ tone: 'stale', text: t('setup.division.changedByOther', { items }) });
        return;
      }
      try {
        await adminRequest(queryClient, () => saveDivisionFormat(division.id, applyDivisionFormat(current.bestOfOverrides, changes)));
      } catch (error) {
        if (error instanceof RpcError && error.code === 'MATCH_LOCKED') {
          closeEditor(null);
          setNotice({ tone: 'error', text: t('setup.division.locked') });
          void queryClient.invalidateQueries({ queryKey: divisionFormatsKey });
          return;
        }
        if (!(error instanceof RpcNetworkError)) {
          setNotice({ tone: 'error', text: error instanceof RpcError ? translateErrorCode(error.code) : t('setup.error.network') });
          return;
        }
        // The answer may be lost after a save: read the list again and compare with what was sent.
        let after: DivisionFormatRecord[] | null = null;
        try {
          after = await readDivisions();
        } catch {
          after = null;
        }
        const now = after?.find((row) => row.id === division.id);
        if (now && keys.every((key) => divisionOwnFormat(now.bestOfOverrides)[key] === changes[key])) {
          closeEditor(division.id);
          void queryClient.invalidateQueries({ queryKey: divisionFormatsKey });
          setNotice({ tone: 'status', text: t('setup.division.saved', { name: division.name }) });
        } else {
          setNotice({ tone: 'error', text: t('setup.division.unknown') });
        }
        return;
      }
      void queryClient.invalidateQueries({ queryKey: divisionFormatsKey });
      closeEditor(division.id);
      setNotice({ tone: 'status', text: t('setup.division.saved', { name: division.name }) });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section ref={panelRef} tabIndex={-1} className="admin-panel admin-setup-divisions" aria-label={t('setup.division.title')}>
      <PanelHeading eyebrow={t('setup.division.eyebrow')} title={t('setup.division.title')} />
      <p className="admin-field-hint">{t('setup.division.hint')}</p>
      {query.isPending && (
        <p className="admin-field-hint" role="status" aria-busy="true">
          {t('setup.division.loading')}
        </p>
      )}
      {query.isError && (
        <div className="admin-load-error">
          <p className="admin-field-error" role="alert">
            {t('setup.division.loadError')}
          </p>
          <button className="admin-secondary-button" type="button" onClick={() => void query.refetch()}>
            {t('setup.division.retry')}
          </button>
        </div>
      )}
      {query.isSuccess && divisions.length === 0 && <p className="admin-field-hint">{t('setup.division.none')}</p>}
      <ul className="admin-division-format-list">
        {divisions.map((division) => {
          const own = divisionOwnFormat(division.bestOfOverrides);
          const hasOwn = FORMAT_KEYS.some((key) => own[key] !== null);
          const pool = division.stage === 'pool';
          const isOpen = editingId === division.id;
          const rowNotice = noticeRow === division.id ? notice : null;
          // #1448: a save refused because the division started meanwhile announces the locked text; the row's own hint
          // then stays away, so the text shows once.
          const lockedShown = rowNotice?.text === t('setup.division.locked');
          return (
            <li key={division.id} className="admin-division-format-row">
              <div className="admin-division-format-head">
                <strong>{division.name}</strong>
                {hasOwn && <span className="admin-division-format-tag">{t('setup.division.custom')}</span>}
                {!pool && <span className="admin-division-format-tag">{t('setup.division.lockedTag')}</span>}
              </div>
              {pool ? (
                <dl className="admin-division-format-values">
                  {FORMAT_KEYS.map((key) => (
                    <div key={String(key)}>
                      <dt>{labelOf(key)}</dt>
                      <dd>
                        {t(`setup.format.short.${effectiveFormat(settings, division.bestOfOverrides, key)}`)}
                        {own[key] !== null && <span className="admin-division-format-own">{t('setup.division.own')}</span>}
                      </dd>
                    </div>
                  ))}
                </dl>
              ) : lockedShown ? null : (
                <p className="admin-field-hint">{t('setup.division.locked')}</p>
              )}
              {pool && isOpen && initial !== null ? (
                <form
                  className="admin-setup-form"
                  aria-label={t('setup.division.editorLabel', { name: division.name })}
                  onSubmit={(event) => {
                    event.preventDefault();
                    void save(division);
                  }}
                  noValidate
                >
                  <BestOfTable
                    id={`setup-division-${division.id}`}
                    rows={FORMAT_KEYS}
                    value={(key) => (key in typed ? (typed[key] as FormatChoice) : initial[key])}
                    inherited={tournament}
                    disabled={saving}
                    onChange={(key, value) => setTyped({ ...typed, [key]: value })}
                  />
                  <p className="admin-field-hint">{t('setup.division.lockNote')}</p>
                  <div className="admin-pin-tools">
                    <button ref={saveRef} className="admin-primary-button" type="submit" disabled={saving}>
                      {saving ? t('setup.division.saving') : t('setup.division.save')}
                    </button>
                    <button className="admin-secondary-button" type="button" disabled={saving} onClick={() => { setNotice(null); closeEditor(division.id); }}>
                      {t('setup.division.cancel')}
                    </button>
                  </div>
                </form>
              ) : pool ? (
                <button
                  id={`setup-division-edit-${division.id}`}
                  className="admin-secondary-button"
                  type="button"
                  aria-label={`${t('setup.division.edit')} ${division.name}`}
                  disabled={saving || openDivision !== null}
                  onClick={() => openEditor(division)}
                >
                  {t('setup.division.edit')}
                </button>
              ) : null}
              <PanelNotice notice={rowNotice} onDone={() => setNotice(null)} />
            </li>
          );
        })}
      </ul>
      <PanelNotice
        notice={divisions.some((division) => division.id === noticeRow) ? null : notice}
        onDone={() => setNotice(null)}
      />
    </section>
  );
}
