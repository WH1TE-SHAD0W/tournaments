import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { RpcError, isUnanswered, randomRequestId } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';
import { adminKey } from '../admin/admin-api';
import { PanelHeading } from '../admin/shared';
import { setupKey, type SetupRecord } from './setup-api';
import { sendSettingsAttempt, type SettingsAttempt } from './settings-attempt';
import type { PinNotice } from './RefereePinPanel';

interface QueueSettingsPanelProps {
  /** The live record from the query cache: its version and settings are the current ones. */
  record: SetupRecord;
  /** True while another form on the page saves; the forms share one tournament version, so they wait for each other. */
  busy: boolean;
  /** True while this panel saves; the page uses it to hold the other forms back. */
  pending: boolean;
  onPendingChange: (pending: boolean) => void;
  /** The saved record (its version is new); the page takes it as the details base only when the details are unchanged. */
  onSaved: (saved: SetupRecord) => void;
  onNotice: (notice: PinNotice) => void;
}

/** The stored mode as the server reads it (`resolveTapToConfirm`): on only when it is `true`, off when absent (TAB-003 item 4). */
function tapToConfirmOf(settings: unknown): boolean {
  return settings !== null && typeof settings === 'object' && (settings as Record<string, unknown>).tapToConfirm === true;
}

/**
 * The tap-to-confirm switch (TAB-003 item 4) on the setup screen. Composed (ADR 0015) from the registration settings panel:
 * the same `admin-panel` with `PanelHeading`, a checkbox `admin-field` with its `admin-field-hint`, and the
 * `admin-primary-button` save. Only `tapToConfirm` is sent, and only when it changed, against the version the admin was
 * looking at. Switching it off applies the waiting refills and swaps at once (server side, #370); the hint says so. A lost
 * answer or a gateway answer (520 up) keeps the attempt: the form then offers only its retry, which sends the same request id.
 */
export function QueueSettingsPanel({ record, busy: otherBusy, pending, onPendingChange, onSaved, onNotice }: QueueSettingsPanelProps) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const saved = tapToConfirmOf(record.settings);
  const [typed, setTyped] = useState<boolean | null>(null);
  const [lost, setLost] = useState<SettingsAttempt | null>(null);
  const value = typed ?? saved;
  const busy = pending || otherBusy;
  const locked = busy || lost !== null;

  async function run(attempt: SettingsAttempt) {
    onPendingChange(true);
    onNotice(null);
    try {
      const next = await sendSettingsAttempt(queryClient, attempt);
      setLost(null);
      setTyped(null);
      // The board's waiting list depends on the mode: it is read again the next time the board needs it.
      void queryClient.invalidateQueries({ queryKey: adminKey('control-room') });
      onSaved(next);
      onNotice({ tone: 'status', text: t('setup.queueSettings.saved') });
    } catch (error) {
      if (isUnanswered(error)) {
        setLost(attempt);
        onNotice({ tone: 'error', text: t('setup.queueSettings.unknown') });
      } else {
        setLost(null);
        if (error instanceof RpcError && error.code === 'STALE_VERSION') {
          await queryClient.invalidateQueries({ queryKey: setupKey });
          onNotice({ tone: 'stale', text: t('setup.queueSettings.stale') });
        } else {
          onNotice({ tone: 'error', text: error instanceof RpcError ? translateErrorCode(error.code) : t('setup.error.network') });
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
      onNotice({ tone: 'status', text: t('setup.queueSettings.unchanged') });
      return;
    }
    void run({ requestId: randomRequestId(), version: record.version, settings: { tapToConfirm: value } });
  }

  return (
    <section className="admin-panel admin-setup-queuesettings" aria-label={t('setup.queueSettings.title')}>
      <PanelHeading eyebrow={t('setup.queueSettings.eyebrow')} title={t('setup.queueSettings.title')} />
      <form className="admin-setup-form" onSubmit={submit} noValidate>
        <div className="admin-form-grid">
          <label className="admin-field admin-field-wide">
            <input
              type="checkbox"
              name="tapToConfirm"
              checked={value}
              disabled={locked}
              onChange={(event) => setTyped(event.target.checked)}
              aria-describedby="setup-queue-tap-hint"
            />
            {t('setup.queueSettings.tapToConfirm')}
            <small id="setup-queue-tap-hint" className="admin-field-hint">
              {t('setup.queueSettings.tapToConfirmHint')}
            </small>
          </label>
        </div>
        <button className="admin-primary-button" type="submit" disabled={busy}>
          {lost !== null ? (
            <>
              <RefreshCw aria-hidden="true" />
              {t('setup.queueSettings.retry')}
            </>
          ) : (
            <>
              {pending ? t('setup.queueSettings.saving') : t('setup.queueSettings.save')}
              <Check aria-hidden="true" />
            </>
          )}
        </button>
      </form>
    </section>
  );
}
