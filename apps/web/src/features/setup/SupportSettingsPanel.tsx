import { useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatIban, isValidIban } from '@tournaments/rules';
import { RpcError, isUnanswered, randomRequestId } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';
import { PanelHeading } from '../admin/shared';
import { PayQr } from '../support/PayQr';
import { setupKey, type SetupRecord } from './setup-api';
import { sendSettingsAttempt, type SettingsAttempt } from './settings-attempt';
import { PanelNotice } from './PanelNotice';
import { useKeepFocus, usePanelNotice } from './panel-notice';
import { checkSupportForm, supportFormOf, supportPatch, tidySupport, type SupportField, type SupportForm } from './support-settings-model';

interface SupportSettingsPanelProps {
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
 * The support details (SPN-011, ADM-002 item 8): the switch, the IBAN, the recipient's name and the organiser's text,
 * with a preview of the QR code. Composed (ADR 0015) from the registration settings panel; a lost answer keeps the
 * attempt, as there.
 */
export function SupportSettingsPanel({ record, busy: otherBusy, pending, onPendingChange, onSaved }: SupportSettingsPanelProps) {
  const { t } = useTranslation('admin');
  const { t: tSponsors } = useTranslation('sponsors');
  const queryClient = useQueryClient();
  const [notice, setNotice] = usePanelNotice();
  const saveRef = useRef<HTMLButtonElement>(null);
  useKeepFocus(pending, saveRef);
  const saved = supportFormOf(record.settings);
  const [typed, setTyped] = useState<Partial<SupportForm>>({});
  const [problem, setProblem] = useState<SupportField | null>(null);
  const [lost, setLost] = useState<SettingsAttempt | null>(null);
  const fields = useRef<Partial<Record<SupportField, HTMLInputElement | HTMLTextAreaElement | null>>>({});
  const form: SupportForm = { ...saved, ...typed };
  const tidy = tidySupport(form);
  const preview = isValidIban(tidy.iban) && checkSupportForm({ ...form, enabled: true }) === null;
  const busy = pending || otherBusy;
  const locked = busy || lost !== null;

  function change(patch: Partial<SupportForm>) {
    setTyped({ ...typed, ...patch });
    setProblem(null);
  }

  async function run(attempt: SettingsAttempt) {
    onPendingChange(true);
    setNotice(null);
    try {
      const next = await sendSettingsAttempt(queryClient, attempt);
      setLost(null);
      setTyped({});
      onSaved(next);
      setNotice({ tone: 'status', text: t('setup.support.saved') });
    } catch (error) {
      if (isUnanswered(error)) {
        setLost(attempt);
        setNotice({ tone: 'error', text: t('setup.support.unknown') });
      } else {
        setLost(null);
        if (error instanceof RpcError && error.code === 'STALE_VERSION') {
          await queryClient.invalidateQueries({ queryKey: setupKey });
          setNotice({ tone: 'stale', text: t('setup.support.stale') });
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
    const wrong = checkSupportForm(form);
    if (wrong !== null) {
      setProblem(wrong);
      fields.current[wrong]?.focus();
      return;
    }
    const settings = supportPatch(saved, form);
    if (settings === null) {
      setTyped({});
      setNotice({ tone: 'status', text: t('setup.support.unchanged') });
      return;
    }
    void run({ requestId: randomRequestId(), version: record.version, settings });
  }

  const invalid = (field: SupportField) => (problem === field ? true : undefined);
  const describedBy = (field: SupportField, hint: string) => (problem === field ? `setup-support-error ${hint}` : hint);

  return (
    <section className="admin-panel admin-setup-support" aria-label={t('setup.support.title')}>
      <PanelHeading eyebrow={t('setup.support.eyebrow')} title={t('setup.support.title')} />
      <form className="admin-setup-form" onSubmit={submit} noValidate>
        <p id="setup-support-public" className="admin-field-hint">
          {t('setup.support.publicHint')}
        </p>
        <div className="admin-form-grid">
          <label className="admin-field admin-field-wide admin-setup-reg-check">
            <input
              type="checkbox"
              name="supportEnabled"
              checked={form.enabled}
              disabled={locked}
              onChange={(event) => change({ enabled: event.target.checked })}
              aria-describedby="setup-support-enabled-hint"
            />
            <span className="admin-setup-reg-label">{t('setup.support.enabled')}</span>
            <small id="setup-support-enabled-hint" className="admin-field-hint">
              {t('setup.support.enabledHint')}
            </small>
          </label>
          <label className="admin-field admin-field-wide">
            {t('setup.support.iban')}
            <input
              ref={(node) => { fields.current.iban = node; }}
              name="iban"
              type="text"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={60}
              value={form.iban}
              disabled={locked}
              onChange={(event) => change({ iban: event.target.value })}
              aria-invalid={invalid('iban')}
              aria-describedby={describedBy('iban', 'setup-support-public')}
            />
          </label>
          <label className="admin-field admin-field-wide">
            {t('setup.support.recipient')}
            <input
              ref={(node) => { fields.current.recipient = node; }}
              name="recipient"
              type="text"
              autoComplete="off"
              maxLength={70}
              value={form.recipient}
              disabled={locked}
              onChange={(event) => change({ recipient: event.target.value })}
              aria-invalid={invalid('recipient')}
              aria-describedby={describedBy('recipient', 'setup-support-public')}
            />
          </label>
          <label className="admin-field admin-field-wide">
            {t('setup.support.text')}
            <textarea
              ref={(node) => { fields.current.text = node; }}
              name="supportText"
              rows={3}
              maxLength={300}
              value={form.text}
              disabled={locked}
              onChange={(event) => change({ text: event.target.value })}
              aria-invalid={invalid('text')}
              aria-describedby={describedBy('text', 'setup-support-text-hint')}
            />
            <small id="setup-support-text-hint" className="admin-field-hint">
              {t('setup.support.textHint')}
            </small>
          </label>
        </div>
        {problem !== null && (
          <p id="setup-support-error" className="admin-field-error" role="alert">
            {t(`setup.support.validation.${problem}`)}
          </p>
        )}
        {preview && (
          <figure className="admin-setup-support-preview">
            <PayQr
              iban={tidy.iban}
              recipient={tidy.recipient}
              note={tSponsors('support.note', { name: record.name })}
              size={200}
              label={tSponsors('support.qrLabel')}
            />
            <figcaption>
              {tidy.recipient}
              <br />
              {formatIban(tidy.iban)}
            </figcaption>
          </figure>
        )}
        <button ref={saveRef} className="admin-primary-button" type="submit" disabled={busy}>
          {lost !== null ? (
            <>
              <RefreshCw aria-hidden="true" />
              {t('setup.support.retry')}
            </>
          ) : (
            <>
              {pending ? t('setup.support.saving') : t('setup.support.save')}
              <Check aria-hidden="true" />
            </>
          )}
        </button>
        <PanelNotice notice={notice} onDone={() => setNotice(null)} />
      </form>
    </section>
  );
}
