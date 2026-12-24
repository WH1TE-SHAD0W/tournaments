import './progress.css';
import { useTranslation } from 'react-i18next';
import { progressPercent } from './progress';

/** DSH-016 item 1: played out of total with its percentage, the prototype's progress line. Shared with the TV. */
export function ProgressBar({ played, total }: { played: number; total: number }) {
  const { t } = useTranslation('dashboard');
  const percent = progressPercent(played, total);
  return (
    <div className="progress-line">
      <strong aria-hidden="true">{percent}<span>{t('progress.percentSign')}</span></strong>
      <div
        className="progress-track"
        role="progressbar"
        aria-label={t('progress.bar')}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={t('progress.value', { played, count: total, percent })}
      >
        <span style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}
