import './registration.css';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Maximize2, Printer, QrCode as QrIcon, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { RpcError, isUnanswered, randomRequestId } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';
import { adminKey, adminRequest } from '../admin/admin-api';
import { PanelHeading } from '../admin/shared';
import { setupKey, type SetupRecord } from './setup-api';
import {
  checkShownKey,
  clearShownKey,
  registrationDroppedKey,
  registrationKeyKey,
  sendRegistrationAction,
  storeShownKey,
  type RegistrationDropped,
} from './registration-api';
import { registrationAddress } from './registration-model';
import { QrCode, RegistrationLargeView } from './RegistrationDialogs';
import { SetupConfirmDialog } from './SetupConfirmDialog';

type Kind = 'open' | 'renew' | 'close';
type Notice = { tone: 'status' | 'error' | 'stale'; text: string } | null;

/**
 * One request the screen has sent. Until its answer is read it is the attempt; a lost answer keeps it, and the only action left
 * is to send that same attempt again: same kind, same request id, same version. The server then replays its first answer (the
 * key included) or refuses it, so a second key is never made by accident and a close is never undone by a second press.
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
 * The registration window (REG-001 item 1), in the setup screen. Closed: a text and the button that opens it. Open: the QR code
 * and the address of the form, copy, print and a full-screen view for a projector, and the two changes that stop the window's
 * code (a new code, a close), each asked first.
 *
 * The key is in memory only (see registration-api.ts). This screen can show it only in the tab that opened the window: after a
 * reload it cannot show it again, and the last code keeps working. While a key is shown, the public check (`GET /api/register`)
 * is asked on mount, on focus and every 30 seconds: a code that no longer opens the window is dropped, and the screen says why.
 * A failed check keeps the QR.
 */
export function RegistrationPanel({ record, busy, onPendingChange, onSaved }: RegistrationPanelProps) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  // Read from the cache only (skipToken): the key was stored by the open answer.
  const keyQuery = useQuery<string | null>({ queryKey: registrationKeyKey, queryFn: skipToken, staleTime: Infinity, gcTime: Infinity });
  const shownKey = typeof keyQuery.data === 'string' ? keyQuery.data : null;
  const droppedQuery = useQuery<RegistrationDropped | null>({ queryKey: registrationDroppedKey, queryFn: skipToken, staleTime: Infinity, gcTime: Infinity });
  const dropped = droppedQuery.data ?? null;
  const open = record.registrationOpen === true;

  // The public check of the shown key. Its answer that the key no longer opens the window drops the key here, in the query; the
  // key is dropped only if it is still the one that was checked. A failed request throws, which keeps the QR.
  useQuery({
    queryKey: adminKey('registration', 'check'),
    queryFn: async () => {
      const key = queryClient.getQueryData<string | null>(registrationKeyKey) ?? null;
      if (key === null) return null;
      const verdict = await checkShownKey(key);
      if ((!verdict.open || !verdict.valid) && queryClient.getQueryData<string | null>(registrationKeyKey) === key) {
        clearShownKey(queryClient);
        queryClient.setQueryData<RegistrationDropped>(registrationDroppedKey, verdict.open ? 'newer' : 'closed');
        // Either way the record on screen is old: without its new version the next action would be refused as stale.
        void queryClient.invalidateQueries({ queryKey: setupKey });
      }
      return verdict;
    },
    enabled: shownKey !== null,
    staleTime: 0,
    refetchInterval: 30_000,
    retry: false,
  });

  const [sending, setSending] = useState<Kind | null>(null);
  const [confirming, setConfirming] = useState<'renew' | 'close' | null>(null);
  // The key the large view was opened for: a view for a code that is gone (or replaced) is not shown.
  const [largeKey, setLargeKey] = useState<string | null>(null);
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

  // The window was seen open and is now closed (here, or by another admin): its code is dropped. Only this change clears it: a
  // code stored just after an opening, before the record shows the window open, is kept.
  const wasOpen = useRef(open);
  useEffect(() => {
    if (wasOpen.current && !open) clearShownKey(queryClient);
    wasOpen.current = open;
  }, [open, queryClient]);

  // While a request has no answer, the screen shows no code: whatever the request did, the code on screen cannot be trusted.
  const address = !lost && shownKey !== null ? registrationAddress(window.location.origin, record.id, shownKey) : null;
  const busyAll = busy || sending !== null;
  const localHost = LOCAL_HOSTS.has(window.location.hostname);

  async function run(next: Attempt) {
    setConfirming(null);
    setNotice(null);
    setSending(next.kind);
    onPendingChange(true);
    try {
      const reply = await adminRequest(queryClient, () =>
        sendRegistrationAction(next.kind === 'close' ? 'close' : 'open', next.expectedVersion, next.requestId),
      );
      setLost(null);
      // The key is taken out of the reply: the record in the cache never holds it.
      const { registrationKey, ...saved } = reply;
      queryClient.setQueryData(setupKey, saved);
      // The record is read again from the server, so a replayed or old answer does not stay in the cache.
      void queryClient.invalidateQueries({ queryKey: setupKey });
      queryClient.setQueryData<RegistrationDropped | null>(registrationDroppedKey, null);
      void queryClient.invalidateQueries({ queryKey: adminKey('registration', 'check') });
      if (next.kind !== 'close' && registrationKey) storeShownKey(queryClient, registrationKey);
      else clearShownKey(queryClient);
      if (next.kind === 'close') setLargeKey(null);
      onSaved(saved);
      const text = next.kind === 'close' ? t('setup.registration.closedDone') : next.kind === 'renew' ? t('setup.registration.renewedDone') : t('setup.registration.openedDone');
      setNotice({ tone: 'status', text });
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
  const droppedText = dropped === 'newer' ? t('setup.registration.droppedNewer') : dropped === 'closed' ? t('setup.registration.droppedClosed') : null;

  return (
    <section className="admin-panel admin-setup-registration" aria-label={t('setup.registration.title')}>
      <PanelHeading eyebrow={t('setup.registration.eyebrow')} title={t('setup.registration.title')} />

      {droppedText !== null && (
        <p className="admin-notice" role="status">
          {droppedText}
        </p>
      )}

      {lost !== null ? (
        <div className="registration-state">
          <button className="admin-primary-button" type="button" disabled={buttonsOff} onClick={retry}>
            <RefreshCw aria-hidden="true" />
            {sending !== null ? t('setup.registration.sending') : t('setup.registration.retry')}
          </button>
        </div>
      ) : (
        <>
          {!open && (
            <div className="registration-state">
              <p className="admin-field-hint">{t('setup.registration.closedText')}</p>
              <button className="admin-primary-button" type="button" disabled={buttonsOff} onClick={() => send('open')}>
                <QrIcon aria-hidden="true" />
                {sending === 'open' ? t('setup.registration.sending') : t('setup.registration.openButton')}
              </button>
            </div>
          )}

          {open && address !== null && (
            <div className="registration-state">
              <p className="admin-field-hint">{t('setup.registration.openText')}</p>
              <QrCode address={address} label={t('setup.registration.qrLabel')} className="registration-qr" size={220} />
              {localHost && <p className="admin-field-hint">{t('setup.registration.localhost')}</p>}
              <p className="admin-field-hint">{t('setup.registration.saveNow')}</p>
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
                    setLargeKey(shownKey);
                  }}
                >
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
              <button
                className="admin-secondary-button"
                type="button"
                disabled={buttonsOff}
                onClick={(event) => {
                  openBy(event);
                  setConfirming('renew');
                }}
              >
                {sending === 'renew' ? t('setup.registration.sending') : t('setup.registration.renewButton')}
              </button>
              <button
                className="admin-secondary-button"
                type="button"
                disabled={buttonsOff}
                onClick={(event) => {
                  openBy(event);
                  setConfirming('close');
                }}
              >
                {sending === 'close' ? t('setup.registration.sending') : t('setup.registration.closeButton')}
              </button>
            </div>
          )}
        </>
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
        <SetupConfirmDialog
          idPrefix="registration-confirm"
          title={t('setup.registration.renewDialog.title')}
          text={t('setup.registration.renewDialog.text')}
          confirmLabel={t('setup.registration.renewDialog.confirm')}
          busyLabel={t('setup.registration.dialog.busy')}
          cancelLabel={t('setup.registration.dialog.cancel')}
          busy={sending !== null}
          onCancel={() => setConfirming(null)}
          onConfirm={() => send('renew')}
          returnTo={opener}
        />
      )}
      {confirming === 'close' && (
        <SetupConfirmDialog
          idPrefix="registration-confirm"
          title={t('setup.registration.closeDialog.title')}
          text={t('setup.registration.closeDialog.text')}
          confirmLabel={t('setup.registration.closeDialog.confirm')}
          busyLabel={t('setup.registration.dialog.busy')}
          cancelLabel={t('setup.registration.dialog.cancel')}
          busy={sending !== null}
          onCancel={() => setConfirming(null)}
          onConfirm={() => send('close')}
          returnTo={opener}
        />
      )}
      {largeKey !== null && largeKey === shownKey && address !== null && (
        <RegistrationLargeView
          name={record.name}
          address={address}
          instruction={instruction}
          onClose={() => setLargeKey(null)}
          returnTo={opener}
        />
      )}
      {open &&
        address !== null &&
        createPortal(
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
