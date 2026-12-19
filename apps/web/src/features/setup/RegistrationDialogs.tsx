import { useRef, type ReactNode } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useDialogBehaviour } from './dialog-behaviour';

/**
 * The tournament's registration QR on the whole screen, for a projector (REG-001 item 1). White, so the code reads from the
 * back. While the window is closed the QR is faded and the line under it says registration is closed.
 */
export function RegistrationLargeView({
  name,
  address,
  instruction,
  inactive = false,
  onClose,
  returnTo,
}: {
  name: string;
  address: string;
  instruction: string;
  inactive?: boolean;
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
        <QrCode
          address={address}
          label={inactive ? t('setup.registration.qrInactiveLabel') : t('setup.registration.qrLabel')}
          className={inactive ? 'registration-large-qr registration-qr-inactive' : 'registration-large-qr'}
          size={1024}
        />
        <p className="registration-large-instruction">{inactive ? t('setup.registration.large.closed') : instruction}</p>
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
