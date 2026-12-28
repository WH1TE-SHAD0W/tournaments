import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { currentConsoleTournamentId } from '@/lib/console-scope';
import { adminRequest } from '../admin/admin-api';
import { detectionsKey, fetchDetections } from './detection-api';
import { waitingForCheck } from './detection-model';

/**
 * DIV-015 Default: on the SSTZ pool of "Kategórie", how many players with the red flag still wait for a person, with a
 * link to "Detekcie". Nothing is shown when there are none or the answer does not come.
 */
export function WaitingForCheck() {
  const { t } = useTranslation('detections');
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: detectionsKey, queryFn: () => adminRequest(queryClient, fetchDetections), retry: false });
  const count = query.data ? waitingForCheck(query.data.players) : 0;
  const tournamentId = currentConsoleTournamentId();
  if (count === 0 || tournamentId === null) return null;
  return (
    <p className="admin-notice">
      <span>{t('waitingLine', { count })}</span>
      <Link to="/admin/t/$tournamentId/detections" params={{ tournamentId }} className="admin-secondary-button">
        {t('title')}
      </Link>
    </p>
  );
}
