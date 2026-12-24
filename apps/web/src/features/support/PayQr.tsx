import { useMemo } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { payBySquare, type PayDetails } from './pay-by-square';

/**
 * The bank-transfer QR code (SPN-011 item 6), shared by the setup preview, the public page and the TV. Always dark on
 * white with its quiet margin, in both themes, so a camera reads it.
 */
export function PayQr({ iban, recipient, note, size, label, className }: PayDetails & { size: number; label: string; className?: string }) {
  const value = useMemo(() => payBySquare({ iban, recipient, note }), [iban, recipient, note]);
  return (
    <QRCodeSVG
      className={className}
      data-testid="pay-qr"
      value={value}
      size={size}
      level="M"
      includeMargin
      bgColor="#FFFFFF"
      fgColor="#0B0B10"
      role="img"
      aria-label={label}
    />
  );
}
