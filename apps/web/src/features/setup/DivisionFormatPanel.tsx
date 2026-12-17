import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { RpcError, RpcNetworkError } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';
import { adminRequest } from '../admin/admin-api';
import { PanelHeading } from '../admin/shared';
import { divisionFormatsKey, fetchDivisionFormats, saveDivisionFormat, type DivisionFormatRecord } from './setup-api';
import { BestOfField } from './BestOfField';
import type { PinNotice } from './RefereePinPanel';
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
  onNotice: (notice: PinNotice) => void;
}

/**
 * The per-division best-of overrides (DIV-010 item 2). Each division shows the value its matches get now, and says which
 * values it sets itself. A division that has left the pool stage keeps its matches as they are: the server refuses a change
 * (MATCH_LOCKED), and the screen says so before the save. Divisions have no version: a save reads the division list again
 * just before it, applies only the keys the admin changed, and sends the result as one whole value.
 */
export function DivisionFormatPanel({ settings, onNotice }: DivisionFormatPanelProps) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: divisionFormatsKey,
    queryFn: () => adminRequest(queryClient, fetchDivisionFormats),
    retry: false,
  });
  const divisions: DivisionFormatRecord[] = query.data ?? [];
  const [openId, setOpenId] = useState<string | null>(null);
  // `initial` is what the admin saw when the editor opened; `typed` holds only the values the admin changed.
  const [initial, setInitial] = useState<Record<FormatKey, FormatChoice> | null>(null);
  const [typed, setTyped] = useState<Partial<Record<FormatKey, FormatChoice>>>({});
  const [saving, setSaving] = useState(false);
  const tournament = tournamentFormat(settings);

  function openEditor(division: DivisionFormatRecord) {
    setOpenId(division.id);
    setInitial(divisionOwnFormat(division.bestOfOverrides));
    setTyped({});
    onNotice(null);
  }

  function closeEditor() {
    setOpenId(null);
    setInitial(null);
    setTyped({});
  }

  async function save(division: DivisionFormatRecord) {
    if (initial === null || saving) return;
    const keys = changedFormatKeys(initial, typed);
    if (keys.length === 0) {
      closeEditor();
      onNotice({ tone: 'status', text: t('setup.division.unchanged') });
      return;
    }
    const changes = Object.fromEntries(keys.map((key) => [key, typed[key]])) as Partial<Record<FormatKey, FormatChoice>>;
    setSaving(true);
    onNotice(null);
    try {
      // The list is read again just before the save: the whole overrides value is sent, so it must be the current one.
      const fresh = await queryClient.fetchQuery({
        queryKey: divisionFormatsKey,
        queryFn: () => adminRequest(queryClient, fetchDivisionFormats),
        staleTime: 0,
      });
      const current = fresh.find((row) => row.id === division.id);
      if (!current) {
        onNotice({ tone: 'error', text: t('setup.division.gone') });
        return;
      }
      if (current.stage !== 'pool') {
        onNotice({ tone: 'error', text: t('setup.division.locked') });
        return;
      }
      await adminRequest(queryClient, () => saveDivisionFormat(division.id, applyDivisionFormat(current.bestOfOverrides, changes)));
      void queryClient.invalidateQueries({ queryKey: divisionFormatsKey });
      closeEditor();
      onNotice({ tone: 'status', text: t('setup.division.saved', { name: division.name }) });
    } catch (error) {
      if (error instanceof RpcError && error.code === 'MATCH_LOCKED') {
        void queryClient.invalidateQueries({ queryKey: divisionFormatsKey });
        onNotice({ tone: 'error', text: t('setup.division.locked') });
      } else if (error instanceof RpcNetworkError) {
        void queryClient.invalidateQueries({ queryKey: divisionFormatsKey });
        onNotice({ tone: 'error', text: t('setup.division.unknown') });
      } else {
        onNotice({ tone: 'error', text: error instanceof RpcError ? translateErrorCode(error.code) : t('setup.error.network') });
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="admin-panel admin-setup-divisions" aria-label={t('setup.division.title')}>
      <PanelHeading eyebrow={t('setup.division.eyebrow')} title={t('setup.division.title')} />
      <p className="admin-field-hint">{t('setup.division.hint')}</p>
      {query.isError && <p className="admin-field-error">{t('setup.division.loadError')}</p>}
      {!query.isError && query.isSuccess && divisions.length === 0 && <p className="admin-field-hint">{t('setup.division.none')}</p>}
      <ul className="admin-division-format-list">
        {divisions.map((division) => {
          const own = divisionOwnFormat(division.bestOfOverrides);
          const hasOwn = FORMAT_KEYS.some((key) => own[key] !== null);
          const locked = division.stage !== 'pool';
          const editing = openId === division.id && initial !== null;
          return (
            <li key={division.id} className="admin-division-format-row">
              <div className="admin-division-format-head">
                <strong>{division.name}</strong>
                {hasOwn && <span className="admin-division-format-tag">{t('setup.division.custom')}</span>}
                {locked && <span className="admin-division-format-tag">{t('setup.division.lockedTag')}</span>}
              </div>
              <dl className="admin-division-format-values">
                {FORMAT_KEYS.map((key) => {
                  const value = effectiveFormat(settings, division.bestOfOverrides, key);
                  const label = key === 'group' ? t('setup.format.group') : t('setup.format.round', { round: key });
                  return (
                    <div key={String(key)}>
                      <dt>{label}</dt>
                      <dd>
                        {t(`setup.format.short.${value}`)}
                        {own[key] !== null && <span className="admin-division-format-own">{t('setup.division.own')}</span>}
                      </dd>
                    </div>
                  );
                })}
              </dl>
              {locked ? (
                <p className="admin-field-hint">{t('setup.division.locked')}</p>
              ) : editing ? (
                <form
                  className="admin-setup-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void save(division);
                  }}
                  noValidate
                >
                  <div className="admin-form-grid">
                    {FORMAT_KEYS.map((key) => (
                      <BestOfField
                        key={String(key)}
                        id={`setup-division-${division.id}-${key}`}
                        label={key === 'group' ? t('setup.format.group') : t('setup.format.round', { round: key })}
                        value={key in typed ? (typed[key] as FormatChoice) : (initial ?? own)[key]}
                        inherited={tournament[key]}
                        disabled={saving}
                        onChange={(value) => setTyped({ ...typed, [key]: value })}
                      />
                    ))}
                  </div>
                  <p className="admin-field-hint">{t('setup.division.lockNote')}</p>
                  <div className="admin-pin-tools">
                    <button className="admin-primary-button" type="submit" disabled={saving}>
                      {saving ? t('setup.division.saving') : t('setup.division.save')}
                    </button>
                    <button className="admin-secondary-button" type="button" disabled={saving} onClick={closeEditor}>
                      {t('setup.division.cancel')}
                    </button>
                  </div>
                </form>
              ) : (
                <button
                  className="admin-secondary-button"
                  type="button"
                  aria-label={`${t('setup.division.edit')} ${division.name}`}
                  disabled={saving || openId !== null}
                  onClick={() => openEditor(division)}
                >
                  {t('setup.division.edit')}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
