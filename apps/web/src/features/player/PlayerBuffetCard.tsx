import { type RefObject } from 'react';
import type { PublicSponsor } from '../sponsors/public-sponsors';
import { PlayerQrCard } from './PlayerQrCard';
import { PlayerThanksPopup } from './PlayerThanksPopup';
import { useServingThanks } from './useServingThanks';

/**
 * The buffet's place on the player's own page: the QR card (BUF-008), which always stays, and after a serving the
 * thank-you popup over the page (SPN-010). With no catering sponsor, or while they cannot be read, the popup still opens,
 * without sponsor lines (item 5). `cardRef` is the card, for the page to see whether it is scrolled into view (SPN-009
 * item 4).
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
  const { thanking, end } = useServingThanks(latestServingAt);
  return (
    <div ref={cardRef} className="player-buffet-card min-w-0">
      <PlayerQrCard playerId={playerId} />
      {thanking && <PlayerThanksPopup catering={catering} onClose={end} />}
    </div>
  );
}
