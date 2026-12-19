import { QRCodeSVG } from 'qrcode.react';
import { useTranslation } from 'react-i18next';
import { QrCode, Sun } from 'lucide-react';
import { qrPayloadOf } from './player-model';

/**
 * "Tvoj QR kód" on the player's own page (BUF-008): a code the buffet scans (BUF-009). Generated in the browser from
 * the id the page already has; composed from the registration confirmation's QR card (ADR 0015).
 */
export function PlayerQrCard({ playerId }: { playerId: string | null | undefined }) {
  const { t } = useTranslation('player');
  const payload = qrPayloadOf({ id: playerId });
  return (
    <section
      aria-labelledby="player-qr-heading"
      className="player-qr-card player-profile-panel mt-3.5 flex min-w-0 flex-col items-center"
    >
      <div className="profile-panel-head w-full">
        <div className="min-w-0">
          <span className="registration-step">{t('qr.eyebrow')}</span>
          <h2 id="player-qr-heading" className="break-words">{t('qr.heading')}</h2>
        </div>
        <span className="qr-icon rounded-lg bg-muted p-2 text-muted-foreground" aria-hidden="true">
          <QrCode className="h-5 w-5" />
        </span>
      </div>
      {payload ? (
        <>
          <div className="qr-code-frame my-2 flex items-center justify-center rounded-xl border bg-white p-4 shadow-inner">
            <QRCodeSVG
              value={payload}
              size={240}
              level="M"
              includeMargin
              bgColor="#FFFFFF"
              fgColor="#0B0B10"
              role="img"
              aria-label={t('qr.imageLabel')}
              data-testid="player-qr"
            />
          </div>
          <p className="mt-2 flex items-center gap-2 text-center text-sm text-muted-foreground">
            <Sun aria-hidden="true" className="h-4 w-4 shrink-0" /> {t('qr.brightness')}
          </p>
          <p className="mt-1 text-center text-xs text-muted-foreground">{t('qr.note')}</p>
        </>
      ) : (
        <p role="status" className="my-4 text-sm text-muted-foreground">{t('qr.unavailable')}</p>
      )}
    </section>
  );
}
