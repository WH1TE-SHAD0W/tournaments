import { Activity } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useProgress } from './progress';
import { ProgressBar } from './ProgressBar';
import { usePublicLive } from './usePublicLive';

/**
 * DSH-016: how far the tournament is, above the tabs. The prototype's "PRIEBEH TURNAJA" card; nothing until the
 * first good read.
 */
export function ProgressWidget() {
  const { t } = useTranslation('dashboard');
  const { data: progress, refetch } = useProgress();
  // DSH-016 item 6: live with the tabs (DSH-001 item 2).
  usePublicLive(() => void refetch({ cancelRefetch: false }));
  if (!progress) return null;
  const numbers = [
    ['present', progress.presentPlayers],
    ['playing', progress.playingPlayers],
    ['played', progress.playedMatches],
    ['total', progress.totalMatches],
  ] as const;

  return (
    <section className="overview-card" aria-label={t('progress.title')}>
      <div className="overview-head">
        <span>{t('progress.title')}</span>
        <Activity aria-hidden="true" />
      </div>
      {progress.totalMatches === 0 ? (
        <p className="progress-none">{t('progress.notStarted')}</p>
      ) : (
        <ProgressBar played={progress.playedMatches} total={progress.totalMatches} />
      )}
      <dl className="progress-numbers">
        {numbers.map(([key, value]) => (
          <div key={key}>
            <dt>{t(`progress.${key}`)}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {progress.playoffsPending && <p className="progress-note">{t('progress.playoffsPending')}</p>}
    </section>
  );
}
