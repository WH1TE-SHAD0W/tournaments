import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useIsFetching, useQueryClient } from '@tanstack/react-query';
import { Check, Eye, EyeOff, KeyRound, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { RpcError, RpcNetworkError } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';
import { adminRequest } from '../admin/admin-api';
import { PanelHeading } from '../admin/shared';
import { fetchSharedPin, saveSharedPin, setupKey, type SetupRecord, type SharedPinKind } from './setup-api';
import { checkRefereePin, generateRefereePin, sanitizeRefereePin, type PinProblem } from './setup-model';
import { PinChangeWarning } from './PinChangeWarning';
import { PanelNotice } from './PanelNotice';
import { usePanelNotice } from './panel-notice';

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
  /** Which shared PIN this panel sets: the referees' (ADM-004, the default) or the buffet's (BUF-001 item 1). */
  kind?: SharedPinKind;
}

/** Where the focus goes after a cancel or a save, whatever its result: the save button. `null` when no step has ended. */
type Restore = 'cancel' | 'save' | null;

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
 * With `kind="buffet"` the same panel sets the buffet PIN (BUF-001 item 1) with its own copy and ids.
 *
 * A change signs every referee (or buffet volunteer) out (SCO-001 item 2, BUF-001 item 3), so when a PIN is already set
 * the save button reads "Zmeniť PIN", carries the warning as a popup (ADM-004 item 11, BUF-001 item 7, #1264) and asks for
 * a confirmation. The focus moves to the question when it opens and comes back to the form when it closes or a save ends.
 */
export function RefereePinPanel({ record, detailsBusy, pending, onPendingChange, onSaved, kind = 'referee' }: RefereePinPanelProps) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const [notice, setNotice] = usePanelNotice();
  const [pin, setPin] = useState('');
  const [pinnedVersion, setPinnedVersion] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const [problem, setProblem] = useState<PinProblem | null>(null);
  const [confirming, setConfirming] = useState(false);
  const fieldRef = useRef<HTMLInputElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef<Restore>(null);
  const restoring = useRef(false);
  // The buffet panel is the same form with its own copy, ids and fields (BUF-001 items 1 and 2).
  const copy = kind === 'buffet' ? 'setup.buffetPin' : 'setup.pin';
  const ids = kind === 'buffet' ? 'setup-buffet-pin' : 'setup-pin';
  const pinSet = (kind === 'buffet' ? record.buffetPinSet : record.refereePinSet) === true;
  const busy = pending || detailsBusy;
  // ADM-004 item 5: the current PIN, asked for only on "Show PIN" and kept in this component's state only.
  // Kept with the version it was read at: a new version may carry a new PIN, so the old one is no longer shown.
  const [revealed, setRevealed] = useState<{ pin: string | null; error: string | null; version: string } | null>(null);
  const current = revealed?.version === record.version ? revealed : null;
  const currentPin = current?.pin ?? null;
  const revealError = current?.error ?? null;
  // "Show PIN" was pressed and its answer is not on screen yet.
  const [revealing, setRevealing] = useState(false);

  function reveal() {
    setRevealed(null);
    setRevealing(true);
  }

  // A save moves the tournament version and may replace the PIN (#1222). So the read waits for a running save and for a
  // refetch of the record (after a lost save answer), and an answer that either of them or a new version overtook is
  // dropped and read again.
  const refreshing = useIsFetching({ queryKey: setupKey, exact: true }) > 0;
  useEffect(() => {
    if (!revealing || busy || refreshing) return;
    let overtaken = false;
    const version = record.version;
    const answer = (pin: string | null, error: string | null) => {
      if (overtaken) return;
      setRevealed({ pin, error, version });
      setRevealing(false);
    };
    adminRequest(queryClient, () => fetchSharedPin(kind)).then(
      (pin) => answer(pin, null),
      (error: unknown) => answer(null, error instanceof RpcError ? translateErrorCode(error.code) : t('setup.error.network')),
    );
    return () => {
      overtaken = true;
    };
  }, [revealing, busy, refreshing, record.version, kind, queryClient, t]);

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
      // Focus the admin moved elsewhere while the PIN was saving is left alone.
      const active = document.activeElement;
      if (active !== null && active !== document.body && active !== element) return;
      restoring.current = target === 'save';
      element.focus({ preventScroll: true });
      restoring.current = false;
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
    setNotice(null);
    try {
      const saved = await adminRequest(queryClient, () => saveSharedPin(kind, sentPin, version));
      queryClient.setQueryData(setupKey, saved);
      setPin('');
      setPinnedVersion(null);
      onSaved(saved);
      setNotice({ tone: 'status', text: t(wasSet ? `${copy}.savedChanged` : `${copy}.savedFirst`) });
    } catch (error) {
      if (error instanceof RpcError && error.code === 'STALE_VERSION') {
        // Another change came first: take the fresh record, then let the next try use its version.
        await queryClient.invalidateQueries({ queryKey: setupKey });
        setPinnedVersion(null);
        setNotice({ tone: 'stale', text: t(`${copy}.stale`) });
      } else if (error instanceof RpcNetworkError) {
        // The answer may be lost after a save: the pin stays, so the retry is the same request.
        void queryClient.invalidateQueries({ queryKey: setupKey });
        setNotice({ tone: 'error', text: t(`${copy}.unknown`) });
      } else {
        setNotice({ tone: 'error', text: error instanceof RpcError ? translateErrorCode(error.code) : t('setup.error.network') });
      }
    } finally {
      onPendingChange(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || confirming) return;
    setNotice(null);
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
    restoreFocus.current = 'cancel';
    setConfirming(false);
  }

  const describedBy = [problem ? `${ids}-error` : null, `${ids}-hint`].filter(Boolean).join(' ');

  return (
    <section className="admin-panel admin-setup-pin">
      <PanelHeading eyebrow={t(`${copy}.eyebrow`)} title={t(`${copy}.title`)} />
      <p className="admin-field-hint admin-setup-pin-status">{pinSet ? t(`${copy}.isSet`) : t(`${copy}.notSet`)}</p>
      {pinSet && (
        <div className="admin-setup-pin-current">
          {currentPin !== null && (
            <label className="admin-field admin-field-wide">
              {t(`${copy}.current`)}
              <output id={`${ids}-current`} className="admin-setup-pin-value" aria-live="polite">
                {currentPin}
              </output>
            </label>
          )}
          <div className="admin-pin-tools">
            <button
              className="admin-secondary-button"
              type="button"
              aria-controls={currentPin !== null ? `${ids}-current` : undefined}
              aria-expanded={currentPin !== null}
              disabled={revealing || (busy && currentPin === null)}
              onClick={() => (currentPin !== null ? setRevealed(null) : reveal())}
            >
              <KeyRound aria-hidden="true" />
              {currentPin !== null ? t(`${copy}.conceal`) : revealing ? t(`${copy}.revealing`) : t(`${copy}.reveal`)}
            </button>
          </div>
          <small className="admin-field-hint">{t(`${copy}.currentHint`)}</small>
          {revealError && (
            <p className="admin-field-error" role="alert">
              {revealError}
            </p>
          )}
        </div>
      )}
      <form className="admin-setup-form" onSubmit={submit} noValidate>
        <div className="admin-form-grid">
          <label className="admin-field admin-field-wide">
            {t(`${copy}.field`)}
            <input
              ref={fieldRef}
              id={ids}
              name={kind === 'buffet' ? 'buffetPin' : 'refereePin'}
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
            <small id={`${ids}-hint`} className="admin-field-hint">
              {t(`${copy}.hint`)}
            </small>
          </label>
        </div>
        <div className="admin-pin-tools admin-setup-pin-actions">
          <button
            className="admin-secondary-button"
            type="button"
            aria-pressed={shown}
            aria-controls={ids}
            disabled={busy}
            onClick={() => setShown(!shown)}
          >
            {shown ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
            {shown ? t(`${copy}.hide`) : t(`${copy}.show`)}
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
            {t(`${copy}.generate`)}
          </button>
          {/* ADM-004 item 11 d and e: with a PIN set the button reads "Zmeniť PIN" and the warning is its popup. Item 11 f:
              it is the last line of the centred column, under the two buttons above. */}
          {!confirming && (
            pinSet ? (
              <PinChangeWarning tipId={`${ids}-warning`} warning={t(`${copy}.warning`)} restoring={restoring}>
                <button ref={saveRef} className="admin-primary-button" type="submit" disabled={busy} aria-describedby={`${ids}-warning`}>
                  {pending ? t(`${copy}.saving`) : t(`${copy}.change`)}
                  <Check aria-hidden="true" />
                </button>
              </PinChangeWarning>
            ) : (
              <button ref={saveRef} className="admin-primary-button" type="submit" disabled={busy}>
                {pending ? t(`${copy}.saving`) : t(`${copy}.save`)}
                <Check aria-hidden="true" />
              </button>
            )
          )}
        </div>
        <PanelNotice notice={notice} onDone={() => setNotice(null)} />
        {problem && (
          <p id={`${ids}-error`} className="admin-field-error" role="alert">
            {t(`${copy}.validation.${problem}`)}
          </p>
        )}
        {confirming && (
          <div className="admin-notice admin-notice-warning" role="group" aria-label={t(`${copy}.confirmText`)}>
            <p id={`${ids}-question`} role="alert">
              {t(`${copy}.confirmText`)}
            </p>
            <button
              ref={confirmRef}
              id={`${ids}-confirm`}
              className="admin-primary-button"
              type="button"
              disabled={busy}
              aria-describedby={`${ids}-question`}
              onClick={() => void send()}
            >
              {t(`${copy}.confirmChange`)}
            </button>
            <button className="admin-secondary-button" type="button" onClick={cancel}>
              {t(`${copy}.cancel`)}
            </button>
          </div>
        )}
      </form>
    </section>
  );
}
