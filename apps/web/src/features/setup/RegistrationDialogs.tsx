import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])';

/**
 * The dialog behaviour of brief item 29, shared by the two dialogs here: the focus moves in when the dialog opens and goes
 * back to the element that opened it when it closes, Tab and Shift+Tab stay inside, and Escape closes it unless `locked`.
 * Timers and listeners only use the element's own methods, never browser globals, so a late callback is safe.
 */
function useDialogBehaviour(
  dialog: RefObject<HTMLElement | null>,
  first: RefObject<HTMLElement | null>,
  onClose: () => void,
  locked: boolean,
  returnTo: HTMLElement | null,
) {
  const opener = useRef<Element | null>(null);
  useEffect(() => {
    opener.current = document.activeElement;
    first.current?.focus();
    return () => {
      // The button that opened the dialog gets the focus back; a browser that does not focus a button on click (Safari) has none.
      const back = (returnTo ?? opener.current) as { focus?: () => void } | null;
      if (back && typeof back.focus === 'function') back.focus();
    };
    // Mount-only: the focus moves in once, and returns once, when the dialog unmounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!locked) onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const sheet = dialog.current;
      if (!sheet) return;
      const items = Array.from(sheet.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) {
        event.preventDefault();
        sheet.focus();
        return;
      }
      const last = items[items.length - 1];
      const head = items[0];
      const active = document.activeElement;
      const outside = !(active instanceof Node) || !sheet.contains(active);
      if (event.shiftKey && (active === head || outside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || outside)) {
        event.preventDefault();
        head.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [dialog, locked, onClose]);
}

/** The question before a change that stops the window's code (REG-001 item 3 and 4): it names what happens. */
export function RegistrationConfirmDialog({
  title,
  text,
  confirmLabel,
  busy,
  onCancel,
  onConfirm,
  returnTo,
}: {
  title: string;
  text: string;
  confirmLabel: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  returnTo: HTMLElement | null;
}) {
  const { t } = useTranslation('admin');
  const dialog = useRef<HTMLElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useDialogBehaviour(dialog, cancel, onCancel, busy, returnTo);
  return (
    <div className="admin-dialog-backdrop registration-dialog-backdrop">
      <section
        ref={dialog}
        tabIndex={-1}
        className="admin-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="registration-confirm-title"
        aria-describedby="registration-confirm-text"
      >
        <header className="admin-dialog-heading">
          <h2 id="registration-confirm-title">{title}</h2>
        </header>
        <div id="registration-confirm-text" className="admin-dialog-text">
          <p>{text}</p>
        </div>
        <div className="admin-dialog-actions">
          <button ref={cancel} type="button" className="admin-secondary-button" onClick={onCancel} disabled={busy}>
            {t('setup.registration.dialog.cancel')}
          </button>
          <button type="button" className="admin-primary-button" onClick={onConfirm} disabled={busy}>
            {busy ? t('setup.registration.dialog.busy') : confirmLabel}
          </button>
        </div>
      </section>
    </div>
  );
}

/** The window's code on the whole screen, for a projector (REG-001 item 1). White, so the code reads from the back. */
export function RegistrationLargeView({
  name,
  address,
  instruction,
  onClose,
  returnTo,
}: {
  name: string;
  address: string;
  instruction: string;
  onClose: () => void;
  returnTo: HTMLElement | null;
}) {
  const { t } = useTranslation('admin');
  const dialog = useRef<HTMLElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  useDialogBehaviour(dialog, close, onClose, false, returnTo);
  return (
    <div className="registration-large-backdrop">
      <section
        ref={dialog}
        tabIndex={-1}
        className="registration-large"
        role="dialog"
        aria-modal="true"
        aria-labelledby="registration-large-name"
      >
        <button ref={close} type="button" className="registration-large-close" onClick={onClose} aria-label={t('setup.registration.large.close')}>
          <X aria-hidden="true" />
        </button>
        <h2 id="registration-large-name" className="registration-large-name">
          {name}
        </h2>
        <QrCode address={address} label={t('setup.registration.qrLabel')} className="registration-large-qr" size={1024} />
        <p className="registration-large-instruction">{instruction}</p>
        <p className="registration-large-address">{address}</p>
      </section>
    </div>
  );
}

/** The QR code with a text alternative: the image is named, and the address is printed as text next to it. */
export function QrCode({ address, label, className, size = 220 }: { address: string; label: string; className?: string; size?: number }): ReactNode {
  return (
    <div className={className} role="img" aria-label={label}>
      <QRCodeSVG value={address} size={size} level="M" includeMargin bgColor="#FFFFFF" fgColor="#0B0B10" aria-hidden="true" />
    </div>
  );
}
