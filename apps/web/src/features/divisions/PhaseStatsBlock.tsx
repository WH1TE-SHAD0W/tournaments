import { Layers, Play, UserCheck, UserMinus, UserX, Users } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { StatCard } from '../admin/shared';
import type { PhaseStats } from './timeline-model';

/**
 * The stats block at the top of the divisions screen (DIV-012 item 2), composed from the prototype's `StatCard` grid
 * (`admin-screens.tsx`, `.admin-stat-grid` / `.admin-stat-card` in `app/admin/admin.css`): five counts of the
 * tournament's active players, and under Nepriradení the "Vytvoriť ďalšiu fázu" button (an `admin-secondary-button`).
 * The button is off while nothing would move (DIV-012 Default) or a save runs.
 */
export function PhaseStatsBlock({
  stats,
  moves,
  buttonId,
  busy,
  onNextPhase,
}: {
  /** The counts, or undefined while the players load or failed (the tiles show a dash). */
  stats: PhaseStats | undefined;
  /** What the next phase would move (DIV-012 item 3). */
  moves: { players: number; divisions: number };
  buttonId: string;
  busy: boolean;
  onNextPhase: () => void;
}) {
  const { t } = useTranslation('divisions');
  const value = (count: number | undefined) => (count === undefined ? '–' : count);
  // Unknown counts (players loading, failed or settling): the button is off, without the "nothing to move" hint.
  const unknown = stats === undefined;
  const nothing = !unknown && moves.players === 0 && moves.divisions === 0;
  return (
    <section className="admin-stat-grid admin-phase-stats" aria-label={t('phase.stats.label')} data-testid="phase-stats">
      <StatCard label={t('phase.stats.registered')} value={value(stats?.registered)} meta={t('phase.stats.registeredMeta')} icon={<Users aria-hidden="true" />} />
      <StatCard label={t('phase.stats.assigned')} value={value(stats?.assigned)} meta={t('phase.stats.assignedMeta')} icon={<UserCheck aria-hidden="true" />} />
      <StatCard label={t('phase.stats.playing')} value={value(stats?.playing)} meta={t('phase.stats.playingMeta')} icon={<Play aria-hidden="true" />} />
      <div className="admin-phase-stats-unassigned">
        <StatCard label={t('phase.stats.unassigned')} value={value(stats?.unassigned)} meta={t('phase.stats.unassignedMeta')} icon={<UserX aria-hidden="true" />} />
        <button
          id={buttonId}
          type="button"
          className="admin-secondary-button admin-next-phase"
          onClick={onNextPhase}
          disabled={busy || unknown || nothing}
          aria-describedby={nothing ? `${buttonId}-hint` : undefined}
        >
          <Layers aria-hidden="true" />
          {t('phase.next')}
        </button>
        {nothing && (
          <p id={`${buttonId}-hint`} className="admin-field-hint">
            {t('phase.nothing')}
          </p>
        )}
      </div>
      <StatCard label={t('phase.stats.absent')} value={value(stats?.absent)} meta={t('phase.stats.absentMeta')} icon={<UserMinus aria-hidden="true" />} />
    </section>
  );
}
