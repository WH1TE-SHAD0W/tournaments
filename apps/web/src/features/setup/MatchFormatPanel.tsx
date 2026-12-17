import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { RpcError, RpcNetworkError } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';
import { adminKey, adminRequest } from '../admin/admin-api';
import { PanelHeading } from '../admin/shared';
import { fetchSetup, saveMatchFormats, setupKey, type SetupRecord } from './setup-api';
import { BestOfField } from './BestOfField';
import { useFormatKeyLabel } from './format-labels';
import type { PinNotice } from './RefereePinPanel';
import {
  PLAYOFF_KEYS,
  changedFormatKeys,
  tournamentFormat,
  tournamentFormatPatch,
  type BestOf,
  type FormatKey,
} from './setup-model';

interface MatchFormatPanelProps {
  /** The live record from the query cache: its version and settings are the current ones. */
  record: SetupRecord;
  /** True while another form on the page saves; the two forms share one tournament version. */
  busy: boolean;
  /** True while this panel saves; the page uses it to hold the other forms back. */
  pending: boolean;
  onPendingChange: (pending: boolean) => void;
  /** The saved record (its version is new); the page takes it as the details base only when the details are unchanged. */
  onSaved: (saved: SetupRecord) => void;
  onNotice: (notice: PinNotice) => void;
}

/** The version a change is made against, and the format values the admin saw when it was pinned. */
interface Pin {
  version: string;
  formats: string;
}

/**
 * The tournament's best-of for the group stage, the preliminary round and each playoff round (DIV-010 items 1 and 2),
 * ported from the prototype's "FORMÁT ZÁPASU · POČET SETOV" field. Only the keys the admin changed are sent, against the
 * version the admin was looking at (pinned when the first change is made). A value is never unset here: "as default"
 * is the value 3.
 *
 * The pin follows the record while the formats stay as the admin saw them: a save of this page's details or PIN moves
 * the version, and that alone must not refuse the format change (the version guard is for a change of the formats).
 * Saving changes only the matches created afterwards; the screen says so.
 */
export function MatchFormatPanel({ record, busy: otherBusy, pending, onPendingChange, onSaved, onNotice }: MatchFormatPanelProps) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const label = useFormatKeyLabel();
  const [typed, setTyped] = useState<Partial<Record<FormatKey, BestOf>>>({});
  const [pin, setPin] = useState<Pin | null>(null);
  const saved = tournamentFormat(record.settings);
  const savedText = JSON.stringify(saved);
  const shownValue = (key: FormatKey): BestOf => typed[key] ?? saved[key];
  const busy = pending || otherBusy;

  function change(key: FormatKey, value: BestOf) {
    setTyped({ ...typed, [key]: value });
    if (pin === null) setPin({ version: record.version, formats: savedText });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const patch = tournamentFormatPatch(saved, typed);
    if (patch === null) {
      setTyped({});
      setPin(null);
      onNotice({ tone: 'status', text: t('setup.format.unchanged') });
      return;
    }
    // While the formats are as the admin saw them, a version change by this page's details or PIN save is not a conflict.
    const version = pin === null || pin.formats === savedText ? record.version : pin.version;
    const sentKeys = changedFormatKeys(saved, typed);
    onPendingChange(true);
    onNotice(null);
    try {
      const next = await adminRequest(queryClient, () => saveMatchFormats(patch, version));
      queryClient.setQueryData(setupKey, next);
      void queryClient.invalidateQueries({ queryKey: adminKey('tournament') });
      setTyped({});
      setPin(null);
      onSaved(next);
      onNotice({ tone: 'status', text: t('setup.format.saved') });
    } catch (error) {
      if (error instanceof RpcError && error.code === 'STALE_VERSION') {
        // Another change came first: take the fresh record; the typed values stay, the next save uses its version.
        await queryClient.invalidateQueries({ queryKey: setupKey });
        setPin(null);
        onNotice({ tone: 'stale', text: t('setup.format.stale') });
      } else if (error instanceof RpcNetworkError) {
        // The answer may be lost after a save: read the record again and compare what was sent with what is stored.
        const fresh: SetupRecord | null = await queryClient
          .fetchQuery({ queryKey: setupKey, queryFn: () => adminRequest(queryClient, fetchSetup), staleTime: 0 })
          .catch(() => null);
        const stored = fresh ? tournamentFormat(fresh.settings) : null;
        if (fresh && stored && sentKeys.every((key) => stored[key] === typed[key])) {
          queryClient.setQueryData(setupKey, fresh);
          void queryClient.invalidateQueries({ queryKey: adminKey('tournament') });
          setTyped({});
          setPin(null);
          onSaved(fresh);
          onNotice({ tone: 'status', text: t('setup.format.saved') });
        } else {
          // Not stored (or unknown): the pin stays, so the retry is the same change.
          onNotice({ tone: 'error', text: t('setup.format.unknown') });
        }
      } else {
        onNotice({ tone: 'error', text: error instanceof RpcError ? translateErrorCode(error.code) : t('setup.error.network') });
      }
    } finally {
      onPendingChange(false);
    }
  }

  return (
    <section className="admin-panel admin-setup-formats" aria-label={t('setup.format.title')}>
      <PanelHeading eyebrow={t('setup.format.eyebrow')} title={t('setup.format.title')} />
      <p className="admin-field-hint">{t('setup.format.effectNote')}</p>
      <form className="admin-setup-form" onSubmit={(event) => void submit(event)} noValidate>
        <div className="admin-form-grid">
          <BestOfField
            id="setup-format-group"
            label={label('group')}
            value={shownValue('group')}
            disabled={busy}
            onChange={(value) => value !== null && change('group', value)}
          />
          {PLAYOFF_KEYS.map((key) => (
            <BestOfField
              key={String(key)}
              id={`setup-format-round-${key}`}
              label={label(key)}
              value={shownValue(key)}
              disabled={busy}
              onChange={(value) => value !== null && change(key, value)}
            />
          ))}
        </div>
        <p className="admin-field-hint">{t('setup.format.roundsNote')}</p>
        <button className="admin-primary-button" type="submit" disabled={busy}>
          {pending ? t('setup.format.saving') : t('setup.format.save')}
          <Check aria-hidden="true" />
        </button>
      </form>
    </section>
  );
}
