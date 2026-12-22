import '../admin/admin-dialog.css';
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Utensils } from 'lucide-react';
import type { PublicSponsor } from '../sponsors/public-sponsors';
import { SponsorMark } from '../sponsors/SponsorParts';

/**
 * The thank-you after a serving (SPN-010): a near-fullscreen popup over the dimmed page. A tap or click anywhere, or
 * Escape, closes it (item 3); the QR card stays underneath. It lists every catering sponsor with the generic line (items 2
 * and 7) and names no food as the player's. Composed from the admin dialog's backdrop and the player page's panel and
 * list (ADR 0015). Focus moves into it and goes back where it was when it closes.
 */
/** A pointer that moves farther than this between down and up was dragging, not tapping. */
const DRAG_PX = 10;

export function PlayerThanksPopup({ catering, onClose }: { catering: PublicSponsor[]; onClose: () => void }) {
  const { t } = useTranslation('player');
  const dialog = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  // Where the pointer went down: a drag (scrolling the list with a mouse) ends in a click too, but is not a tap (item 7).
  const down = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    const active = document.activeElement;
    const opener = active instanceof HTMLElement && active !== document.body ? active : null;
    dialog.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close.current();
      } else if (event.key === 'Tab') {
        // Nothing in it takes focus: the focus stays on the dialog while it is open.
        event.preventDefault();
        dialog.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  return createPortal(
    <div
      className="admin-dialog-backdrop player-thanks-backdrop"
      onPointerDown={(event) => {
        down.current = { x: event.clientX, y: event.clientY };
      }}
      onClick={(event) => {
        const start = down.current;
        down.current = null;
        if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > DRAG_PX) return;
        close.current();
      }}
    >
      <section
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="player-thanks-heading"
        tabIndex={-1}
        className="player-thanks-popup player-thanks-card player-profile-panel focus:outline-none"
      >
        <div className="profile-panel-head">
          <div className="min-w-0">
            <span className="registration-step">{t('qr.eyebrow')}</span>
            <h2 id="player-thanks-heading" className="break-words">{t('thanks.heading')}</h2>
          </div>
          <span className="rounded-lg bg-muted p-2 text-muted-foreground" aria-hidden="true">
            <Utensils className="h-5 w-5" />
          </span>
        </div>
        {catering.length > 0 && (
          <ul>
            {catering.map((sponsor) => (
              <li key={sponsor.id}>
                <SponsorMark address={sponsor.logoUrl} />
                <div>
                  <strong>{t('thanks.sentence', { name: sponsor.name })}</strong>
                  {sponsor.thankYouText && <span>{sponsor.thankYouText}</span>}
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="player-thanks-hint">{t('thanks.hint')}</p>
      </section>
    </div>,
    document.body,
  );
}
