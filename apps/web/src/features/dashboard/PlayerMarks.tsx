import './player-marks.css';

import { useTranslation } from 'react-i18next';
import { Timer } from 'lucide-react';
import type { PlayerMarksView } from './player-marks';

/**
 * The marks beside a player's name on the public Tables tab (DSH-002 item 2), the TV (DSH-007 item 2) and the admin
 * control room (TAB-006 item 1), composed from
 * the referee screen's card shapes and its Timer icon, as the prototype has no card or used-timeout state. Each mark is
 * an image with its Slovak name. The timeout icon shows only when `showTimeout` (the TV's setting, ADM-002 item 1);
 * nothing renders when there is no mark.
 */
export function PlayerMarks({ marks, showTimeout = true }: { marks: PlayerMarksView; showTimeout?: boolean }) {
  const { t } = useTranslation('dashboard');
  const timeout = showTimeout && marks.timeoutUsed;
  if (!marks.yellow && !marks.red && !timeout) return null;
  return (
    <span className="player-marks">
      {marks.yellow && <span className="player-mark-card mark-yellow" role="img" aria-label={t('marks.yellow')} />}
      {marks.red && <span className="player-mark-card mark-red" role="img" aria-label={t('marks.red')} />}
      {timeout && (
        <span className="player-mark-timeout" role="img" aria-label={t('marks.timeout')}>
          <Timer aria-hidden="true" />
        </span>
      )}
    </span>
  );
}
