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
import {
  checkRegistrationForm,
  registrationSettingsOf,
  registrationSettingsPatch,
  toRegistrationForm,
  type RegistrationSettingsForm,
} from './registration-settings-model';

interface RegistrationSettingsPanelProps {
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

/**
 * The registration settings (REG-005 items 1 and 2, REG-002 item 1) on the setup screen: the player cap, the waitlist, the
 * approval mode and the optional phone and email fields. Only the keys the admin changed are sent, against the version the
 * admin was looking at. What was typed stays on a failed save. A lost answer or a gateway answer (520 up) keeps the attempt:
 * the form then offers only its retry, which sends the same request id.
 *
 * Layout (#1329): the cap input is narrow with its hint beside it; every checkbox is a 44 px box on the left with its label
 * on the same line, the explanation under the label; the labels use the match format table's row-label font.
 */
export function RegistrationSettingsPanel({ record, busy: otherBusy, pending, onPendingChange, onSaved }: RegistrationSettingsPanelProps) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const [notice, setNotice] = usePanelNotice();
  const saveRef = useRef<HTMLButtonElement>(null);
  useKeepFocus(pending, saveRef);
  const saved = registrationSettingsOf(record.settings);
  const [typed, setTyped] = useState<Partial<RegistrationSettingsForm>>({});
  const [problem, setProblem] = useState<boolean>(false);
  const [lost, setLost] = useState<SettingsAttempt | null>(null);
  const capRef = useRef<HTMLInputElement>(null);
  const form: RegistrationSettingsForm = { ...toRegistrationForm(saved), ...typed };
  const busy = pending || otherBusy;
  const locked = busy || lost !== null;

  function change(patch: Partial<RegistrationSettingsForm>) {
    setTyped({ ...typed, ...patch });
    setProblem(false);
  }

  async function run(attempt: SettingsAttempt) {
    onPendingChange(true);
    setNotice(null);
    try {
      const next = await sendSettingsAttempt(queryClient, attempt);
      setLost(null);
      setTyped({});
      onSaved(next);
      setNotice({ tone: 'status', text: t('setup.regSettings.saved') });
    } catch (error) {
      if (isUnanswered(error)) {
        // The answer may be lost after the server saved: the attempt stays, and only its own retry is offered.
        setLost(attempt);
        setNotice({ tone: 'error', text: t('setup.regSettings.unknown') });
      } else {
        setLost(null);
        if (error instanceof RpcError && error.code === 'STALE_VERSION') {
          await queryClient.invalidateQueries({ queryKey: setupKey });
          setNotice({ tone: 'stale', text: t('setup.regSettings.stale') });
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
    setNotice(null);
    if (checkRegistrationForm(form) !== null) {
      setProblem(true);
      capRef.current?.focus();
      return;
    }
    const settings = registrationSettingsPatch(saved, form);
    if (settings === null) {
      setTyped({});
      setNotice({ tone: 'status', text: t('setup.regSettings.unchanged') });
      return;
    }
    void run({ requestId: randomRequestId(), version: record.version, settings });
  }

  return (
    <section className="admin-panel admin-setup-regsettings" aria-label={t('setup.regSettings.title')}>
      <PanelHeading eyebrow={t('setup.regSettings.eyebrow')} title={t('setup.regSettings.title')} />
      <form className="admin-setup-form" onSubmit={submit} noValidate>
        <div className="admin-form-grid">
          <label className="admin-field admin-field-wide admin-setup-reg-cap">
            <span className="admin-setup-reg-label">{t('setup.regSettings.cap')}</span>
            <span className="admin-setup-reg-cap-row">
              <input
                ref={capRef}
                id="setup-reg-cap"
                name="playerCap"
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
                value={form.playerCap}
                disabled={locked}
                onChange={(event) => change({ playerCap: event.target.value })}
                aria-invalid={problem ? true : undefined}
                aria-describedby={problem ? 'setup-reg-error setup-reg-cap-hint' : 'setup-reg-cap-hint'}
              />
              <small id="setup-reg-cap-hint" className="admin-field-hint">
                {t('setup.regSettings.capHint')}
              </small>
            </span>
          </label>
          <label className="admin-field admin-field-wide admin-setup-reg-check">
            <input
              type="checkbox"
              name="waitlistEnabled"
              checked={form.waitlistEnabled}
              disabled={locked}
              onChange={(event) => change({ waitlistEnabled: event.target.checked })}
              aria-describedby="setup-reg-waitlist-hint"
            />
            <span className="admin-setup-reg-label">{t('setup.regSettings.waitlist')}</span>
            <small id="setup-reg-waitlist-hint" className="admin-field-hint">
              {t('setup.regSettings.waitlistHint')}
            </small>
          </label>
          <label className="admin-field admin-field-wide admin-setup-reg-check">
            <input
              type="checkbox"
              name="approvalMode"
              checked={form.approvalMode}
              disabled={locked}
              onChange={(event) => change({ approvalMode: event.target.checked })}
              aria-describedby="setup-reg-approval-hint"
            />
            <span className="admin-setup-reg-label">{t('setup.regSettings.approval')}</span>
            <small id="setup-reg-approval-hint" className="admin-field-hint">
              {t('setup.regSettings.approvalHint')}
            </small>
          </label>
          <fieldset className="admin-field admin-field-wide admin-setup-reg-contacts">
            <legend className="admin-setup-reg-label">{t('setup.regSettings.contactLegend')}</legend>
            <label className="admin-setup-reg-check">
              <input
                type="checkbox"
                name="phoneEnabled"
                checked={form.phoneEnabled}
                disabled={locked}
                onChange={(event) => change({ phoneEnabled: event.target.checked })}
              />
              <span className="admin-setup-reg-label">{t('setup.regSettings.phone')}</span>
            </label>
            <label className="admin-setup-reg-check">
              <input
                type="checkbox"
                name="emailEnabled"
                checked={form.emailEnabled}
                disabled={locked}
                onChange={(event) => change({ emailEnabled: event.target.checked })}
              />
              <span className="admin-setup-reg-label">{t('setup.regSettings.email')}</span>
            </label>
            <small className="admin-field-hint">{t('setup.regSettings.contactHint')}</small>
          </fieldset>
        </div>
        {problem && (
          <p id="setup-reg-error" className="admin-field-error" role="alert">
            {t('setup.regSettings.validation.capInvalid')}
          </p>
        )}
        <button ref={saveRef} className="admin-primary-button" type="submit" disabled={busy}>
          {lost !== null ? (
            <>
              <RefreshCw aria-hidden="true" />
              {t('setup.regSettings.retry')}
            </>
          ) : (
            <>
              {pending ? t('setup.regSettings.saving') : t('setup.regSettings.save')}
              <Check aria-hidden="true" />
            </>
          )}
        </button>
        <PanelNotice notice={notice} onDone={() => setNotice(null)} />
      </form>
    </section>
  );
}
