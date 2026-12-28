import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { currentConsoleTournamentId } from '@/lib/console-scope';
import type { AdminPlayer } from './players-api';

/** A tap opens this player in "Detekcie" (DET-007 items 1 and 7); only the player's id goes into the address. */
function ToDetections({ playerId, className, label, children }: { playerId: string; className: string; label: string; children: string }) {
  const tournamentId = currentConsoleTournamentId() ?? 'current';
  return (
    <Link to="/admin/t/$tournamentId/detections" params={{ tournamentId }} search={{ player: playerId }} className={className} aria-label={label}>
      {children}
    </Link>
  );
}

/** DET-007 items 1 and 2: the flag beside the name, red "SSTZ" or "SSTZ?", orange "SSTZ ✓" (the text tells them apart, not the colour). */
export function DetectionFlag({ player }: { player: AdminPlayer }) {
  const { t } = useTranslation('players');
  // DET-007 item 2: orange "SSTZ ✓" as long as the state is "SSTZ"; otherwise the red flag of an open detection.
  const verified = player.detection?.verification === 'verified';
  const flag = verified ? 'verified' : player.detection?.flag;
  if (!flag) return null;
  const text = t(`detection.flag.${flag}`);
  return (
    <ToDetections playerId={player.id} className={verified ? 'admin-sstz-flag admin-sstz-verified' : 'admin-sstz-flag'} label={t('detection.open', { value: text, name: player.name })}>
      {text}
    </ToDetections>
  );
}

/** DET-007 item 7: the value of the column "Overenie SSTZ"; a confirmed player without an active licence has "✓" after it. */
export function VerificationValue({ player }: { player: AdminPlayer }) {
  const { t } = useTranslation('players');
  if (!player.detection) return null;
  const { verification, confirmed } = player.detection;
  const value = t(`detection.value.${verification}`);
  const tick = confirmed && (verification === 'licence_inactive' || verification === 'licence_unknown');
  const text = tick ? t('detection.confirmed', { value }) : value;
  return (
    <ToDetections
      playerId={player.id}
      className={verification === 'found' ? 'admin-sstz-value admin-sstz-found' : verification === 'verified' ? 'admin-sstz-value admin-sstz-verified' : 'admin-sstz-value'}
      label={t('detection.open', { value: text, name: player.name })}
    >
      {text}
    </ToDetections>
  );
}
