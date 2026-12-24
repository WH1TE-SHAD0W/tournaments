import './tv-progress.css';
import { useTranslation } from 'react-i18next';
import type { Progress } from '../dashboard/progress';
import { ProgressBar } from '../dashboard/ProgressBar';

/**
 * DSH-007 item 7: the tournament's progress (DSH-016) on every view, on the right of the title row. In the TV layout
 * it is positioned out of the flow, beside the subtitle and the page pill and under the title, so it takes no height
 * from the cards and never meets a long title. The playoff note is not shown here; a failed read keeps the numbers.
 */
export function TvProgress({ progress }: { progress: Progress | undefined }) {
  const { t } = useTranslation('tv');
  const { t: td } = useTranslation('dashboard');
  if (!progress) return null;
  return (
    <section className="tv-progress" aria-label={t('progress.label')}>
      <dl className="tv-progress-players">
        <div>
          <dt>{td('progress.present')}</dt>
          <dd>{progress.presentPlayers}</dd>
        </div>
        <div>
          <dt>{td('progress.playing')}</dt>
          <dd>{progress.playingPlayers}</dd>
        </div>
      </dl>
      {progress.totalMatches === 0 ? (
        <p className="tv-progress-none">{td('progress.notStarted')}</p>
      ) : (
        <div className="tv-progress-matches">
          <ProgressBar played={progress.playedMatches} total={progress.totalMatches} />
          <span>{t('progress.matches', { played: progress.playedMatches, count: progress.totalMatches })}</span>
        </div>
      )}
    </section>
  );
}
