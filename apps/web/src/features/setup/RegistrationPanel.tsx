import './registration.css';

import { useEffect, useRef, useState } from 'react';
import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Maximize2, Printer, QrCode as QrIcon, TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { RpcError, isNoAnswer, randomRequestId } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';
import { adminRequest } from '../admin/admin-api';
import { PanelHeading } from '../admin/shared';
import { setupKey, type SetupRecord } from './setup-api';
import { clearShownKey, registrationKeyKey, sendRegistrationAction, storeShownKey } from './registration-api';
import { registrationAddress } from './registration-model';
import { QrCode, RegistrationConfirmDialog, RegistrationLargeView } from './RegistrationDialogs';

type Kind = 'open' | 'renew' | 'close';
type Notice = { tone: 'status' | 'error' | 'stale'; text: string } | null;

/**
 * One request the screen has sent and not yet had an answer to. A lost answer keeps it: the same kind sent again reuses the
 * request id and the version it was first sent with, so the server replays the first answer (the key included) and a second
 * key is never made by accident.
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

/**
 * The registration window (REG-001 item 1), in the setup screen. Closed: a text and the button that opens it. Open: the QR code
 * and the address of the form, copy, print and a full-screen view for a projector, and the two changes that stop the window's
 * code (a new code, a close), each asked first.
 *
 * The key is in memory only (see registration-api.ts). This screen can show it only in the tab that opened the window: after a
 * reload the screen says so and offers a new code. Another admin's change is seen only when it changes the tournament's version
 * (a close, or a change of details); a new code by another admin does not change the version, so the code shown here may then
 * no longer work. The text says so; the screen never claims the shown code is valid.
 */
export function RegistrationPanel({ record, busy, onPendingChange, onSaved }: RegistrationPanelProps) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  // Read from the cache only (skipToken): the key was stored by the open answer, and the cache drops it on sign-out.
  const keyQuery = useQuery<string | null>({ queryKey: registrationKeyKey, queryFn: skipToken, staleTime: Infinity, gcTime: Infinity });
  const shownKey = typeof keyQuery.data === 'string' ? keyQuery.data : null;
  const open = record.registrationOpen === true;

  const [sending, setSending] = useState<Kind | null>(null);
  const [confirming, setConfirming] = useState<'renew' | 'close' | null>(null);
  const [largeShown, setLargeShown] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const attempt = useRef<Attempt | null>(null);
  // The button that opened a dialog: the dialog gives the focus back to it when it closes.
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  const openBy = (event: { currentTarget: HTMLElement }) => setOpener(event.currentTarget);
  const noticeRef = useRef<HTMLParagraphElement>(null);

  // A result takes the focus, so a keyboard or screen-reader user hears it.
  useEffect(() => {
    if (notice) noticeRef.current?.focus();
  }, [notice]);

  // The window was seen open and is now closed (here, or by another admin): its code is dropped. Only this change clears it: a
  // code stored just after an opening, before the record shows the window open, is kept.
  const wasOpen = useRef(open);
  useEffect(() => {
    if (wasOpen.current && !open) clearShownKey(queryClient);
    wasOpen.current = open;
  }, [open, queryClient]);

  const address = shownKey !== null ? registrationAddress(window.location.origin, shownKey) : null;
  const busyAll = busy || sending !== null;

  async function send(kind: Kind) {
    if (busyAll) return;
    const previous = attempt.current;
    const next: Attempt = previous && previous.kind === kind ? previous : { kind, requestId: randomRequestId(), expectedVersion: record.version };
    attempt.current = next;
    setConfirming(null);
    setNotice(null);
    setSending(kind);
    onPendingChange(true);
    try {
      const reply = await adminRequest(queryClient, () =>
        sendRegistrationAction(kind === 'close' ? 'close' : 'open', next.expectedVersion, next.requestId),
      );
      attempt.current = null;
      // The key is taken out of the reply: the record in the cache never holds it.
      const { registrationKey, ...saved } = reply;
      queryClient.setQueryData(setupKey, saved);
      if (kind !== 'close' && registrationKey) storeShownKey(queryClient, registrationKey);
      else clearShownKey(queryClient);
      onSaved(saved);
      const text = kind === 'close' ? t('setup.registration.closedDone') : kind === 'renew' ? t('setup.registration.renewedDone') : t('setup.registration.openedDone');
      setNotice({ tone: 'status', text });
    } catch (error) {
      if (isNoAnswer(error)) {
        // The answer may be lost after the server acted: the attempt stays, so the same request is sent again.
        void queryClient.invalidateQueries({ queryKey: setupKey });
        setNotice({ tone: 'error', text: t('setup.registration.unknown') });
      } else {
        attempt.current = null;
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

      {!open && (
        <div className="registration-state">
          <p className="admin-field-hint">{t('setup.registration.closedText')}</p>
          <button className="admin-primary-button" type="button" disabled={buttonsOff} onClick={() => void send('open')}>
            <QrIcon aria-hidden="true" />
            {sending === 'open' ? t('setup.registration.sending') : t('setup.registration.openButton')}
          </button>
        </div>
      )}

      {open && address !== null && (
        <div className="registration-state">
          <p className="admin-field-hint">{t('setup.registration.openText')}</p>
          <QrCode address={address} label={t('setup.registration.qrLabel')} className="registration-qr" size={220} />
          <p className="registration-address-label">{t('setup.registration.addressLabel')}</p>
          <p className="registration-address">{address}</p>
          <p className="registration-hedge">
            <TriangleAlert aria-hidden="true" />
            {t('setup.registration.hedge')}
          </p>
          <div className="registration-tools">
            <button className="admin-secondary-button" type="button" disabled={buttonsOff} onClick={() => void copyAddress(address)}>
              <Copy aria-hidden="true" />
              {t('setup.registration.copy')}
            </button>
            <button className="admin-secondary-button" type="button" disabled={buttonsOff} onClick={() => window.print()}>
              <Printer aria-hidden="true" />
              {t('setup.registration.print')}
            </button>
            <button className="admin-secondary-button" type="button" disabled={buttonsOff} onClick={(event) => {
                openBy(event);
                setLargeShown(true);
              }}>
              <Maximize2 aria-hidden="true" />
              {t('setup.registration.large.open')}
            </button>
          </div>
        </div>
      )}

      {open && address === null && (
        <div className="registration-state">
          <p className="admin-field-hint">{t('setup.registration.openNoKeyText')}</p>
        </div>
      )}

      {open && (
        <div className="registration-tools">
          <button className="admin-secondary-button" type="button" disabled={buttonsOff} onClick={(event) => {
              openBy(event);
              setConfirming('renew');
            }}>
            {sending === 'renew' ? t('setup.registration.sending') : t('setup.registration.renewButton')}
          </button>
          <button className="admin-secondary-button" type="button" disabled={buttonsOff} onClick={(event) => {
              openBy(event);
              setConfirming('close');
            }}>
            {sending === 'close' ? t('setup.registration.sending') : t('setup.registration.closeButton')}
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

      {confirming === 'renew' && (
        <RegistrationConfirmDialog
          title={t('setup.registration.renewDialog.title')}
          text={t('setup.registration.renewDialog.text')}
          confirmLabel={t('setup.registration.renewDialog.confirm')}
          busy={sending !== null}
          onCancel={() => setConfirming(null)}
          onConfirm={() => void send('renew')}
          returnTo={opener}
        />
      )}
      {confirming === 'close' && (
        <RegistrationConfirmDialog
          title={t('setup.registration.closeDialog.title')}
          text={t('setup.registration.closeDialog.text')}
          confirmLabel={t('setup.registration.closeDialog.confirm')}
          busy={sending !== null}
          onCancel={() => setConfirming(null)}
          onConfirm={() => void send('close')}
          returnTo={opener}
        />
      )}
      {largeShown && open && address !== null && (
        <RegistrationLargeView name={record.name} address={address} instruction={instruction} onClose={() => setLargeShown(false)} returnTo={opener} />
      )}
      {open && address !== null && (
        <section className="registration-print-sheet" aria-hidden="true">
          <h2>{record.name}</h2>
          <QrCode address={address} label={t('setup.registration.qrLabel')} className="registration-print-qr" size={420} />
          <p className="registration-print-address">{address}</p>
          <p className="registration-print-instruction">{instruction}</p>
        </section>
      )}
    </section>
  );
}
