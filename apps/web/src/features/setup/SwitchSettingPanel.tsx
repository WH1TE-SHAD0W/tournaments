import { useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { RpcError, isUnanswered, randomRequestId } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';
import { PanelHeading } from '../admin/shared';
import { setupKey, type SetupRecord } from './setup-api';
import { sendSettingsAttempt, type SettingsAttempt } from './settings-attempt';
import { PanelNotice } from './PanelNotice';
import { useKeepFocus, usePanelNotice } from './panel-notice';

export interface SwitchSettingPanelProps {
  /** The live record from the query cache: its version and settings are the current ones. */
  record: SetupRecord;
  /** True while another form on the page saves; the forms share one tournament version, so they wait for each other. */
  busy: boolean;
  /** True while this panel saves; the page uses it to hold the other forms back. */
  pending: boolean;
  onPendingChange: (pending: boolean) => void;
  /** The saved record (its version is new); the page takes it as the details base only when the details are unchanged. */
  onSaved: (saved: SetupRecord) => void;
}

/** One boolean tournament setting as the server reads it: an absent or non-boolean value is the setting's default. */
function switchSettingOf(settings: unknown, key: string, defaultOn: boolean): boolean {
  if (settings === null || typeof settings !== 'object') return defaultOn;
  const value = (settings as Record<string, unknown>)[key];
  return typeof value === 'boolean' ? value : defaultOn;
}

type SwitchText = 'eyebrow' | 'title' | 'label' | 'hint' | 'save' | 'saving' | 'retry' | 'saved' | 'unknown' | 'stale' | 'unchanged';

/** What one switch panel saves and says: the settings key, its default and the `admin` locale keys under `texts`. */
export interface SwitchSetting {
  /** The settings key the switch sends, alone and only when it changed. */
  key: string;
  defaultOn: boolean;
  /** The `admin` locale section with eyebrow, title, label, hint, save, saving, retry, saved, unknown, stale, unchanged. */
  texts: 'setup.queueSettings' | 'setup.tvSettings';
  /** The panel's class, after `admin-panel`. */
  className: string;
  /** Run after a save, e.g. to read a screen that depends on the setting again. */
  afterSave?: () => void;
}

/**
 * One on/off tournament setting on the setup screen (the tap-to-confirm switch of TAB-003 item 4, #370, and the TV's
 * timeout icon of ADM-002 item 1). Composed (ADR 0015) from the registration settings panel: the same `admin-panel` with
 * `PanelHeading`, a checkbox `admin-field` with its `admin-field-hint`, and the `admin-primary-button` save. Only its key
 * is sent, and only when it changed, against the version the admin was looking at. A lost answer or a gateway answer
 * (520 up) keeps the attempt: the form then offers only its retry, which sends the same request id.
 */
export function SwitchSettingPanel({
  setting,
  record,
  busy: otherBusy,
  pending,
  onPendingChange,
  onSaved,
}: SwitchSettingPanelProps & { setting: SwitchSetting }) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const [notice, setNotice] = usePanelNotice();
  const saveRef = useRef<HTMLButtonElement>(null);
  useKeepFocus(pending, saveRef);
  // Both sections carry the same keys (admin.json), so one section's key type stands for either.
  const text = (key: SwitchText) => t(`${setting.texts}.${key}` as `setup.queueSettings.${SwitchText}`);
  const saved = switchSettingOf(record.settings, setting.key, setting.defaultOn);
  const hintId = `setup-${setting.key}-hint`;
  const [typed, setTyped] = useState<boolean | null>(null);
  const [lost, setLost] = useState<SettingsAttempt | null>(null);
  const value = typed ?? saved;
  const busy = pending || otherBusy;
  const locked = busy || lost !== null;

  async function run(attempt: SettingsAttempt) {
    onPendingChange(true);
    setNotice(null);
    try {
      const next = await sendSettingsAttempt(queryClient, attempt);
      setLost(null);
      setTyped(null);
      setting.afterSave?.();
      onSaved(next);
      setNotice({ tone: 'status', text: text('saved') });
    } catch (error) {
      if (isUnanswered(error)) {
        setLost(attempt);
        setNotice({ tone: 'error', text: text('unknown') });
      } else {
        setLost(null);
        if (error instanceof RpcError && error.code === 'STALE_VERSION') {
          await queryClient.invalidateQueries({ queryKey: setupKey });
          setNotice({ tone: 'stale', text: text('stale') });
        } else {
          setNotice({ tone: 'error', text: error instanceof RpcError ? translateErrorCode(error.code) : t('setup.error.network') });
        }
      }
    } finally {
      onPendingChange(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (lost !== null) {
      void run(lost);
      return;
    }
    if (value === saved) {
      setTyped(null);
      setNotice({ tone: 'status', text: text('unchanged') });
      return;
    }
    void run({ requestId: randomRequestId(), version: record.version, settings: { [setting.key]: value } });
  }

  return (
    <section className={`admin-panel ${setting.className}`} aria-label={text('title')}>
      <PanelHeading eyebrow={text('eyebrow')} title={text('title')} />
      <form className="admin-setup-form" onSubmit={submit} noValidate>
        <div className="admin-form-grid">
          <label className="admin-field admin-field-wide">
            <input
              type="checkbox"
              name={setting.key}
              checked={value}
              disabled={locked}
              onChange={(event) => setTyped(event.target.checked)}
              aria-describedby={hintId}
            />
            {text('label')}
            <small id={hintId} className="admin-field-hint">
              {text('hint')}
            </small>
          </label>
        </div>
        <button ref={saveRef} className="admin-primary-button" type="submit" disabled={busy}>
          {lost !== null ? (
            <>
              <RefreshCw aria-hidden="true" />
              {text('retry')}
            </>
          ) : (
            <>
              {pending ? text('saving') : text('save')}
              <Check aria-hidden="true" />
            </>
          )}
        </button>
        <PanelNotice notice={notice} onDone={() => setNotice(null)} />
      </form>
    </section>
  );
}
