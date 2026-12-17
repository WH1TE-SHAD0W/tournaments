import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Eye, EyeOff, RefreshCw, TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { RpcError, RpcNetworkError } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';
import { adminRequest } from '../admin/admin-api';
import { PanelHeading } from '../admin/shared';
import { saveRefereePin, setupKey, type SetupRecord } from './setup-api';
import { checkRefereePin, generateRefereePin, sanitizeRefereePin, type PinProblem } from './setup-model';

/** What the page shows after a result: the same shape as the details form's notice. */
export type PinNotice = { tone: 'status' | 'error' | 'stale'; text: string } | null;

interface RefereePinPanelProps {
  /** The record the admin is looking at: its version is the one the change is made against. */
  record: SetupRecord;
  /** True while the details form is saving; the two forms share one tournament version, so they wait for each other. */
  detailsBusy: boolean;
  /** True while this panel is saving; the page uses it to hold the details form back. */
  pending: boolean;
  onPendingChange: (pending: boolean) => void;
  /** A saved record (its version is new); the page takes it as the base and keeps whatever the admin typed in the details. */
  onSaved: (saved: SetupRecord) => void;
  onNotice: (notice: PinNotice) => void;
}

/**
 * The shared referee PIN (ADM-004 item 1), ported from the prototype's "SPOLOČNÝ PIN ROZHODCOV" field. The server keeps
 * only a hash, so the field starts empty and the screen says only whether a PIN is set. The typed PIN lives in this
 * component's state and is sent once; it is never put in the query cache, the URL or storage. After a save the field
 * is emptied; after a refused or lost save it keeps the typed PIN so the admin can send it again.
 *
 * A change signs every referee out (SCO-001 item 2), so the screen warns first and asks for a confirmation when a PIN is
 * already set.
 */
export function RefereePinPanel({ record, detailsBusy, pending, onPendingChange, onSaved, onNotice }: RefereePinPanelProps) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const [pin, setPin] = useState('');
  const [shown, setShown] = useState(false);
  const [problem, setProblem] = useState<PinProblem | null>(null);
  const [confirming, setConfirming] = useState(false);
  const pinSet = record.refereePinSet === true;
  const busy = pending || detailsBusy;

  async function send() {
    const version = record.version;
    const sentPin = pin;
    const wasSet = pinSet;
    setConfirming(false);
    onPendingChange(true);
    onNotice(null);
    try {
      const saved = await adminRequest(queryClient, () => saveRefereePin(sentPin, version));
      queryClient.setQueryData(setupKey, saved);
      setPin('');
      onSaved(saved);
      onNotice({ tone: 'status', text: t(wasSet ? 'setup.pin.savedChanged' : 'setup.pin.savedFirst') });
    } catch (error) {
      if (error instanceof RpcError && error.code === 'STALE_VERSION') {
        void queryClient.invalidateQueries({ queryKey: setupKey });
        onNotice({ tone: 'stale', text: t('setup.pin.stale') });
      } else if (error instanceof RpcNetworkError) {
        void queryClient.invalidateQueries({ queryKey: setupKey });
        onNotice({ tone: 'error', text: t('setup.pin.unknown') });
      } else {
        onNotice({ tone: 'error', text: error instanceof RpcError ? translateErrorCode(error.code) : t('setup.error.network') });
      }
    } finally {
      onPendingChange(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || confirming) return;
    const found = checkRefereePin(pin);
    setProblem(found);
    if (found) {
      document.getElementById('setup-pin')?.focus();
      return;
    }
    if (pinSet) {
      setConfirming(true);
      document.getElementById('setup-pin-confirm')?.focus();
      return;
    }
    void send();
  }

  const describedBy = [problem ? 'setup-pin-error' : null, 'setup-pin-hint'].filter(Boolean).join(' ');

  return (
    <section className="admin-panel admin-setup-pin">
      <PanelHeading eyebrow={t('setup.pin.eyebrow')} title={t('setup.pin.title')} />
      <p className="admin-field-hint">{pinSet ? t('setup.pin.isSet') : t('setup.pin.notSet')}</p>
      <p className="admin-notice admin-notice-warning">
        <TriangleAlert aria-hidden="true" />
        {t('setup.pin.warning')}
      </p>
      <form className="admin-setup-form" onSubmit={submit} noValidate>
        <div className="admin-form-grid">
          <label className="admin-field admin-field-wide">
            {t('setup.pin.field')}
            <input
              id="setup-pin"
              name="refereePin"
              type={shown ? 'text' : 'password'}
              inputMode="numeric"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              value={pin}
              disabled={busy || confirming}
              onChange={(event) => {
                setPin(sanitizeRefereePin(event.target.value));
                setProblem(null);
              }}
              aria-invalid={problem ? true : undefined}
              aria-describedby={describedBy}
            />
            <small id="setup-pin-hint" className="admin-field-hint">
              {t('setup.pin.hint')}
            </small>
          </label>
        </div>
        <div className="admin-pin-tools">
          <button
            className="admin-secondary-button"
            type="button"
            aria-pressed={shown}
            aria-controls="setup-pin"
            disabled={busy}
            onClick={() => setShown(!shown)}
          >
            {shown ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
            {shown ? t('setup.pin.hide') : t('setup.pin.show')}
          </button>
          <button
            className="admin-secondary-button"
            type="button"
            disabled={busy || confirming}
            onClick={() => {
              setPin(generateRefereePin());
              setProblem(null);
            }}
          >
            <RefreshCw aria-hidden="true" />
            {t('setup.pin.generate')}
          </button>
        </div>
        {problem && (
          <p id="setup-pin-error" className="admin-field-error" role="alert">
            {t(`setup.pin.validation.${problem}`)}
          </p>
        )}
        {confirming ? (
          <div className="admin-notice admin-notice-warning" role="group" aria-label={t('setup.pin.confirmText')}>
            <p>{t('setup.pin.confirmText')}</p>
            <button id="setup-pin-confirm" className="admin-primary-button" type="button" disabled={busy} onClick={() => void send()}>
              {t('setup.pin.confirmChange')}
            </button>
            <button className="admin-secondary-button" type="button" onClick={() => setConfirming(false)}>
              {t('setup.pin.cancel')}
            </button>
          </div>
        ) : (
          <button className="admin-primary-button" type="submit" disabled={busy}>
            {pending ? t('setup.pin.saving') : t('setup.pin.save')}
            <Check aria-hidden="true" />
          </button>
        )}
      </form>
    </section>
  );
}
