import './registration.css';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Copy, Maximize2, Printer, QrCode as QrIcon, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { RpcError, isUnanswered, randomRequestId } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';
import { adminRequest } from '../admin/admin-api';
import { PanelHeading } from '../admin/shared';
import { setupKey, type SetupRecord } from './setup-api';
import { sendRegistrationAction } from './registration-api';
import { registrationAddress } from './registration-model';
import { QrCode, RegistrationLargeView } from './RegistrationDialogs';
import { SetupConfirmDialog } from './SetupConfirmDialog';

type Kind = 'open' | 'close';
type Notice = { tone: 'status' | 'error' | 'stale'; text: string } | null;

/**
 * One request the screen has sent. Until its answer is read it is the attempt; a lost answer keeps it, and the only action left
 * is to send that same attempt again: same kind, same request id, same version. The server then replays its first answer or
 * refuses it, so a close is never undone by a second press.
 */
interface Attempt {
  kind: Kind;
  requestId: string;
  expectedVersion: string;
}

interface RegistrationPanelProps {
  /** The live record from the query cache: its version and window state are the current ones. */
  record: SetupRecord;
  /** True while another form on the page is saving; the forms share one tournament version, so they wait for each other. */
  busy: boolean;
  onPendingChange: (pending: boolean) => void;
  /** A saved record (its version is new); the page takes it as the details base only when the details are unchanged. */
  onSaved: (saved: SetupRecord) => void;
}

/** The names a browser on the same machine uses: a phone cannot open an address that points at this computer. */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * The registration window (REG-001 items 1-4, #1226), in the setup screen. The tournament has one stable address,
 * `/t/<id>/register`, with no key in it, so the panel always shows its QR code, the address, copy, print and a full-screen view
 * for a projector: also after a reload and while the window is closed, when the QR is shown inactive (faded) and the text says
 * registration is closed. Opening and closing the window is the only gate: closed, the button that opens it; open, the close,
 * asked first. Reopening uses the same QR, so nothing has to be printed again.
 */
export function RegistrationPanel({ record, busy, onPendingChange, onSaved }: RegistrationPanelProps) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const open = record.registrationOpen === true;

  const [sending, setSending] = useState<Kind | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [large, setLarge] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [lost, setLost] = useState<Attempt | null>(null);
  // The button that opened a dialog: the dialog gives the focus back to it when it closes.
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  const openBy = (event: { currentTarget: HTMLElement }) => setOpener(event.currentTarget);
  const noticeRef = useRef<HTMLParagraphElement>(null);

  // A result takes the focus, so a keyboard or screen-reader user hears it.
  useEffect(() => {
    if (notice) noticeRef.current?.focus();
  }, [notice]);

  const address = registrationAddress(window.location.origin, record.id);
  const busyAll = busy || sending !== null;
  const localHost = LOCAL_HOSTS.has(window.location.hostname);
  const qrLabel = open ? t('setup.registration.qrLabel') : t('setup.registration.qrInactiveLabel');
  const qrClass = open ? 'registration-qr' : 'registration-qr registration-qr-inactive';

  async function run(next: Attempt) {
    setConfirming(false);
    setNotice(null);
    setSending(next.kind);
    onPendingChange(true);
    try {
      const saved = await adminRequest(queryClient, () => sendRegistrationAction(next.kind, next.expectedVersion, next.requestId));
      setLost(null);
      queryClient.setQueryData(setupKey, saved);
      // The record is read again from the server, so a replayed or old answer does not stay in the cache.
      void queryClient.invalidateQueries({ queryKey: setupKey });
      onSaved(saved);
      setNotice({ tone: 'status', text: next.kind === 'close' ? t('setup.registration.closedDone') : t('setup.registration.openedDone') });
    } catch (error) {
      if (isUnanswered(error)) {
        // The answer may be lost after the server acted: the attempt stays, and only its own retry is offered.
        setLost(next);
        setNotice({ tone: 'error', text: t('setup.registration.unknown') });
      } else {
        setLost(null);
        if (error instanceof RpcError && error.status === 401) {
          setNotice({ tone: 'error', text: t('setup.registration.session') });
        } else if (error instanceof RpcError && error.code === 'STALE_VERSION') {
          void queryClient.invalidateQueries({ queryKey: setupKey });
          setNotice({ tone: 'stale', text: t('setup.registration.stale') });
        } else {
          setNotice({ tone: 'error', text: error instanceof RpcError ? translateErrorCode(error.code) : t('setup.registration.network') });
        }
      }
    } finally {
      setSending(null);
      onPendingChange(false);
    }
  }

  function send(kind: Kind) {
    if (busyAll || lost !== null) return;
    void run({ kind, requestId: randomRequestId(), expectedVersion: record.version });
  }

  function retry() {
    if (busyAll || lost === null) return;
    void run(lost);
  }

  async function copyAddress(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setNotice({ tone: 'status', text: t('setup.registration.copied') });
    } catch {
      setNotice({ tone: 'error', text: t('setup.registration.copyFailed') });
    }
  }

  const buttonsOff = busyAll;
  const instruction = t('setup.registration.instruction');

  return (
    <section className="admin-panel admin-setup-registration" aria-label={t('setup.registration.title')}>
      <PanelHeading eyebrow={t('setup.registration.eyebrow')} title={t('setup.registration.title')} />

      <div className="registration-state">
        <p className="admin-field-hint">{open ? t('setup.registration.openText') : t('setup.registration.closedText')}</p>
        <QrCode address={address} label={qrLabel} className={qrClass} size={220} />
        {localHost && <p className="admin-field-hint">{t('setup.registration.localhost')}</p>}
        <p className="registration-address-label">{t('setup.registration.addressLabel')}</p>
        <p className="registration-address">{address}</p>
        <div className="registration-tools">
          <button className="admin-secondary-button" type="button" disabled={buttonsOff} onClick={() => void copyAddress(address)}>
            <Copy aria-hidden="true" />
            {t('setup.registration.copy')}
          </button>
          <button className="admin-secondary-button" type="button" disabled={buttonsOff} onClick={() => window.print()}>
            <Printer aria-hidden="true" />
            {t('setup.registration.print')}
          </button>
          <button
            className="admin-secondary-button"
            type="button"
            disabled={buttonsOff}
            onClick={(event) => {
              openBy(event);
              setLarge(true);
            }}
          >
            <Maximize2 aria-hidden="true" />
            {t('setup.registration.large.open')}
          </button>
        </div>
      </div>

      {lost !== null ? (
        <div className="registration-state">
          <button className="admin-primary-button" type="button" disabled={buttonsOff} onClick={retry}>
            <RefreshCw aria-hidden="true" />
            {sending !== null ? t('setup.registration.sending') : t('setup.registration.retry')}
          </button>
        </div>
      ) : open ? (
        <div className="registration-tools">
          <button
            className="admin-secondary-button"
            type="button"
            disabled={buttonsOff}
            onClick={(event) => {
              openBy(event);
              setConfirming(true);
            }}
          >
            {sending === 'close' ? t('setup.registration.sending') : t('setup.registration.closeButton')}
          </button>
        </div>
      ) : (
        <div className="registration-state">
          <button className="admin-primary-button" type="button" disabled={buttonsOff} onClick={() => send('open')}>
            <QrIcon aria-hidden="true" />
            {sending === 'open' ? t('setup.registration.sending') : t('setup.registration.openButton')}
          </button>
        </div>
      )}

      {notice && (
        <p
          ref={noticeRef}
          tabIndex={-1}
          className={notice.tone === 'status' ? 'admin-notice' : 'admin-notice admin-notice-error'}
          role={notice.tone === 'status' ? 'status' : 'alert'}
        >
          {notice.text}
        </p>
      )}

      {confirming && (
        <SetupConfirmDialog
          idPrefix="registration-confirm"
          title={t('setup.registration.closeDialog.title')}
          text={t('setup.registration.closeDialog.text')}
          confirmLabel={t('setup.registration.closeDialog.confirm')}
          busyLabel={t('setup.registration.dialog.busy')}
          cancelLabel={t('setup.registration.dialog.cancel')}
          busy={sending !== null}
          onCancel={() => setConfirming(false)}
          onConfirm={() => send('close')}
          returnTo={opener}
        />
      )}
      {large && (
        <RegistrationLargeView
          name={record.name}
          address={address}
          instruction={instruction}
          inactive={!open}
          onClose={() => setLarge(false)}
          returnTo={opener}
        />
      )}
      {createPortal(
        <div className="registration-print-portal" aria-hidden="true">
          <section className="registration-print-sheet">
            <h2>{record.name}</h2>
            <QrCode address={address} label={t('setup.registration.qrLabel')} className="registration-print-qr" size={420} />
            <p className="registration-print-address">{address}</p>
            <p className="registration-print-instruction">{instruction}</p>
          </section>
        </div>,
        document.body,
      )}
    </section>
  );
}
