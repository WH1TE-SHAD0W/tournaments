import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Eye, EyeOff, KeyRound, RefreshCw, TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { RpcError, RpcNetworkError } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';
import { adminRequest } from '../admin/admin-api';
import { PanelHeading } from '../admin/shared';
import { fetchRefereePin, saveRefereePin, setupKey, type SetupRecord } from './setup-api';
import { checkRefereePin, generateRefereePin, sanitizeRefereePin, type PinProblem } from './setup-model';

/** What the page shows after a result: the same shape as the details form's notice. */
export type PinNotice = { tone: 'status' | 'error' | 'stale'; text: string } | null;

interface RefereePinPanelProps {
  /** The live record from the query cache (not the details form's base): its version and PIN status are the current ones. */
  record: SetupRecord;
  /** True while the details form is saving; the two forms share one tournament version, so they wait for each other. */
  detailsBusy: boolean;
  /** True while this panel is saving; the page uses it to hold the details form back. */
  pending: boolean;
  onPendingChange: (pending: boolean) => void;
  /** A saved record (its version is new); the page takes it as the details base only when the details are unchanged. */
  onSaved: (saved: SetupRecord) => void;
  onNotice: (notice: PinNotice) => void;
}

/** Where the focus goes after a cancel or a refused or lost save: the save button, or nowhere (a result notice takes it). */
type Restore = 'save' | null;

/**
 * The shared referee PIN (ADM-004 item 1), ported from the prototype's "SPOLOČNÝ PIN ROZHODCOV" field. The field starts
 * empty and the screen says only whether a PIN is set; the current PIN is asked for only by "Show current PIN" (ADM-004
 * item 5, composed from the panel's secondary button and field label). The typed PIN lives in this component's state and
 * is sent in the request body only.
 *
 * The version is pinned when the admin starts typing (or generates a PIN): a background refetch then cannot let this
 * save replace a PIN another admin saved in between. A refused save (409) releases the pin once the fresh record has
 * arrived, so the next try uses the new version. A lost answer keeps the pin, so the retry is the same request.
 *
 * A change signs every referee out (SCO-001 item 2), so the screen warns first and asks for a confirmation when a PIN is
 * already set. The focus moves to the question when it opens and comes back to the form when it closes or a save ends.
 */
export function RefereePinPanel({ record, detailsBusy, pending, onPendingChange, onSaved, onNotice }: RefereePinPanelProps) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const [pin, setPin] = useState('');
  const [pinnedVersion, setPinnedVersion] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const [problem, setProblem] = useState<PinProblem | null>(null);
  const [confirming, setConfirming] = useState(false);
  const fieldRef = useRef<HTMLInputElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef<Restore>(null);
  const pinSet = record.refereePinSet === true;
  const busy = pending || detailsBusy;
  // ADM-004 item 5: the current PIN, asked for only on "Show PIN" and kept in this component's state only.
  // Kept with the version it was read at: a new version may carry a new PIN, so the old one is no longer shown.
  const [revealed, setRevealed] = useState<{ pin: string | null; error: string | null; version: string } | null>(null);
  const [revealing, setRevealing] = useState(false);
  const current = revealed?.version === record.version ? revealed : null;
  const currentPin = current?.pin ?? null;
  const revealError = current?.error ?? null;

  async function reveal() {
    const version = record.version;
    setRevealing(true);
    setRevealed(null);
    try {
      const pin = await adminRequest(queryClient, () => fetchRefereePin());
      setRevealed({ pin, error: null, version });
    } catch (error) {
      setRevealed({ pin: null, error: error instanceof RpcError ? translateErrorCode(error.code) : t('setup.error.network'), version });
    } finally {
      setRevealing(false);
    }
  }

  // Focus: the question takes it when it opens; otherwise a step's end puts it back on the form.
  useEffect(() => {
    if (confirming) {
      confirmRef.current?.focus();
      return;
    }
    const target = restoreFocus.current;
    if (target === null || busy) return;
    const element = saveRef.current;
    if (element && !element.disabled) {
      restoreFocus.current = null;
      element.focus();
    }
  }, [confirming, busy]);

  /** Typing pins the version the admin is looking at; clearing the field releases it. */
  function typed(value: string) {
    const next = sanitizeRefereePin(value);
    setPin(next);
    setProblem(null);
    if (next === '') setPinnedVersion(null);
    else if (pinnedVersion === null) setPinnedVersion(record.version);
  }

  async function send() {
    const version = pinnedVersion ?? record.version;
    const sentPin = pin;
    const wasSet = pinSet;
    setConfirming(false);
    restoreFocus.current = 'save';
    onPendingChange(true);
    onNotice(null);
    try {
      const saved = await adminRequest(queryClient, () => saveRefereePin(sentPin, version));
      queryClient.setQueryData(setupKey, saved);
      setPin('');
      setPinnedVersion(null);
      // The result notice takes the focus (the screen's rule for every result), so the focus never falls to the body.
      restoreFocus.current = null;
      onSaved(saved);
      onNotice({ tone: 'status', text: t(wasSet ? 'setup.pin.savedChanged' : 'setup.pin.savedFirst') });
    } catch (error) {
      if (error instanceof RpcError && error.code === 'STALE_VERSION') {
        // Another change came first: take the fresh record, then let the next try use its version.
        await queryClient.invalidateQueries({ queryKey: setupKey });
        setPinnedVersion(null);
        onNotice({ tone: 'stale', text: t('setup.pin.stale') });
      } else if (error instanceof RpcNetworkError) {
        // The answer may be lost after a save: the pin stays, so the retry is the same request.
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
      fieldRef.current?.focus();
      return;
    }
    if (pinSet) {
      setConfirming(true);
      return;
    }
    void send();
  }

  function cancel() {
    restoreFocus.current = 'save';
    setConfirming(false);
  }

  const describedBy = [problem ? 'setup-pin-error' : null, 'setup-pin-hint'].filter(Boolean).join(' ');

  return (
    <section className="admin-panel admin-setup-pin">
      <PanelHeading eyebrow={t('setup.pin.eyebrow')} title={t('setup.pin.title')} />
      <p className="admin-field-hint">{pinSet ? t('setup.pin.isSet') : t('setup.pin.notSet')}</p>
      {pinSet && (
        <div className="admin-setup-pin-current">
          {currentPin !== null && (
            <label className="admin-field admin-field-wide">
              {t('setup.pin.current')}
              <output id="setup-pin-current" className="admin-setup-pin-value" aria-live="polite">
                {currentPin}
              </output>
            </label>
          )}
          <div className="admin-pin-tools">
            <button
              className="admin-secondary-button"
              type="button"
              aria-controls={currentPin !== null ? 'setup-pin-current' : undefined}
              aria-expanded={currentPin !== null}
              disabled={revealing}
              onClick={() => (currentPin !== null ? setRevealed(null) : void reveal())}
            >
              <KeyRound aria-hidden="true" />
              {currentPin !== null ? t('setup.pin.conceal') : revealing ? t('setup.pin.revealing') : t('setup.pin.reveal')}
            </button>
          </div>
          <small className="admin-field-hint">{t('setup.pin.currentHint')}</small>
          {revealError && (
            <p className="admin-field-error" role="alert">
              {revealError}
            </p>
          )}
        </div>
      )}
      <p className="admin-notice admin-notice-warning">
        <TriangleAlert aria-hidden="true" />
        {t('setup.pin.warning')}
      </p>
      <form className="admin-setup-form" onSubmit={submit} noValidate>
        <div className="admin-form-grid">
          <label className="admin-field admin-field-wide">
            {t('setup.pin.field')}
            <input
              ref={fieldRef}
              id="setup-pin"
              name="refereePin"
              type={shown ? 'text' : 'password'}
              inputMode="numeric"
              autoComplete="one-time-code"
              autoCapitalize="off"
              spellCheck={false}
              value={pin}
              disabled={busy || confirming}
              onChange={(event) => typed(event.target.value)}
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
              // A generated PIN is shown, so the admin sees what to pass on before saving.
              setShown(true);
              typed(generateRefereePin());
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
            <p id="setup-pin-question" role="alert">
              {t('setup.pin.confirmText')}
            </p>
            <button
              ref={confirmRef}
              id="setup-pin-confirm"
              className="admin-primary-button"
              type="button"
              disabled={busy}
              aria-describedby="setup-pin-question"
              onClick={() => void send()}
            >
              {t('setup.pin.confirmChange')}
            </button>
            <button className="admin-secondary-button" type="button" onClick={cancel}>
              {t('setup.pin.cancel')}
            </button>
          </div>
        ) : (
          <button ref={saveRef} className="admin-primary-button" type="submit" disabled={busy}>
            {pending ? t('setup.pin.saving') : t('setup.pin.save')}
            <Check aria-hidden="true" />
          </button>
        )}
      </form>
    </section>
  );
}
