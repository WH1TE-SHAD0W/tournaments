import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Utensils } from 'lucide-react';
import type { PublicSponsor } from '../sponsors/public-sponsors';
import { SponsorMark } from '../sponsors/SponsorParts';
import { PlayerQrCard } from './PlayerQrCard';
import { useServingThanks } from './useServingThanks';

/**
 * The buffet's place on the player's own page: the QR card (BUF-008), and after a serving a thank-you to the catering
 * sponsors in its stead (SPN-010). With no catering sponsor, or while they cannot be read, the QR card stays (item 5).
 * `cardRef` is this place in either state, for the page to see whether it is scrolled into view (SPN-009 item 4).
 */
export function PlayerBuffetCard({
  cardRef,
  playerId,
  latestServingAt,
  catering,
}: {
  cardRef: RefObject<HTMLDivElement | null>;
  playerId: string | null | undefined;
  latestServingAt: string | null | undefined;
  catering: PublicSponsor[];
}) {
  const { t } = useTranslation('player');
  const { thanking, end } = useServingThanks(latestServingAt);
  const thanked = thanking && catering.length > 0;

  // The button goes with the thank-you. After a tap on it, or when it held the focus as the time ran out, the focus moves
  // to the QR card, which also brings it into view; otherwise the page stays where it is.
  const refocus = useRef(false);
  useEffect(() => {
    if (thanked || !refocus.current) return;
    refocus.current = false;
    cardRef.current?.focus();
  }, [thanked, cardRef]);

  return (
    <div ref={cardRef} tabIndex={-1} className="player-buffet-card min-w-0 focus:outline-none">
      {/* Always mounted, so the change is read out. */}
      <p aria-live="polite" className="sr-only">{thanked ? t('thanks.heading') : ''}</p>
      {thanked ? (
        <ThankYou
          catering={catering}
          refocus={refocus}
          onShowQr={() => {
            refocus.current = true;
            end();
          }}
        />
      ) : (
        <PlayerQrCard playerId={playerId} />
      )}
    </div>
  );
}

/** Composed from the QR card's panel and the player page's list and button (ADR 0015). It names no food as the player's (item 2). */
function ThankYou({ catering, refocus, onShowQr }: { catering: PublicSponsor[]; refocus: RefObject<boolean>; onShowQr: () => void }) {
  const { t } = useTranslation('player');
  const button = useRef<HTMLButtonElement>(null);
  // Read as the thank-you goes, while its button is still in the page.
  useLayoutEffect(() => {
    const shown = button.current;
    return () => {
      if (shown && shown === document.activeElement) refocus.current = true;
    };
  }, [refocus]);
  return (
    <section aria-labelledby="player-thanks-heading" className="player-thanks-card player-profile-panel mt-3.5">
      <div className="profile-panel-head">
        <div className="min-w-0">
          <span className="registration-step">{t('qr.eyebrow')}</span>
          <h2 id="player-thanks-heading" className="break-words">{t('thanks.heading')}</h2>
        </div>
        <span className="rounded-lg bg-muted p-2 text-muted-foreground" aria-hidden="true">
          <Utensils className="h-5 w-5" />
        </span>
      </div>
      <ul>
        {catering.map((sponsor) => (
          <li key={sponsor.id}>
            <SponsorMark address={sponsor.logoUrl} />
            <div>
              <strong>{sponsor.cateringItem ? t('thanks.sentence', { item: sponsor.cateringItem, name: sponsor.name }) : sponsor.name}</strong>
              {sponsor.thankYouText && <span>{sponsor.thankYouText}</span>}
            </div>
          </li>
        ))}
      </ul>
      <button
        ref={button}
        type="button"
        className="mt-3 min-h-11 w-full rounded-lg bg-primary px-4 py-3 font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
        onClick={onShowQr}
      >
        {t('thanks.showQr')}
      </button>
    </section>
  );
}
