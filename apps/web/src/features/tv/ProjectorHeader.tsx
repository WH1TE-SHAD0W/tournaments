import { useTranslation } from 'react-i18next';
import { BrandLogo } from '@/components/BrandLogo';
import { progressPercent, type Progress } from '../dashboard/progress';

/** A heading longer than this takes two smaller lines, so the header keeps one height on every page. */
const LONG_TITLE = 28;

function Figure({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-baseline gap-2 whitespace-nowrap">
      <dt className="text-xs font-bold text-projector-muted min-[1600px]:text-sm">{label}</dt>
      <dd className="m-0 font-projector text-3xl font-extrabold leading-none tabular-nums text-projector-text min-[1600px]:text-4xl">{value}</dd>
    </div>
  );
}

/** The design's match completion: the percentage, the matches played and the bar (DSH-007 item 7, DSH-016). */
function Matches({ progress }: { progress: Progress }) {
  const { t } = useTranslation('tv');
  const { t: td } = useTranslation('dashboard');
  const { playedMatches: played, totalMatches: total } = progress;
  if (total === 0) return <p className="m-0 text-sm font-bold text-projector-text min-[1600px]:text-base">{td('progress.notStarted')}</p>;
  const percent = progressPercent(played, total);
  return (
    <div className="flex items-center gap-3">
      <strong aria-hidden="true" className="font-projector text-3xl font-extrabold leading-none tabular-nums text-projector-text min-[1600px]:text-4xl">
        {percent}{td('progress.percentSign')}
      </strong>
      <div className="flex min-w-[165px] flex-col gap-1">
        <span className="whitespace-nowrap font-mono text-sm font-extrabold leading-none tabular-nums text-projector-text min-[1600px]:text-base">
          {t('progress.matches', { played, count: total })}
        </span>
        <div
          className="h-2.5 w-full overflow-hidden rounded-full bg-projector-track"
          role="progressbar"
          aria-label={td('progress.bar')}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-valuetext={td('progress.value', { played, count: total, percent })}
        >
          <div className="h-full rounded-full bg-projector-accent" style={{ width: `${percent}%` }} />
        </div>
      </div>
    </div>
  );
}

/**
 * The projector mode's top panel (DSH-007 item 18): brand, the page's heading over the event's line, the tournament's
 * numbers and the page of several, all in the design's one row; the live state and the look's toggle follow in `TvScreen`.
 */
export function ProjectorHeader({
  title,
  event,
  progress,
  pill,
}: {
  title: string;
  event: string | null;
  progress: Progress | undefined;
  pill: { page: number; pages: number } | null;
}) {
  const { t } = useTranslation('tv');
  const { t: td } = useTranslation('dashboard');
  return (
    <>
      <span className="brand text-projector-text">
        <BrandLogo className="brand-mark" />
        <span>{t('brand.name')}<span className="brand-period">{t('brand.period')}</span></span>
      </span>
      <div aria-hidden="true" className="tv-wall-rule h-7 w-[2px] shrink-0 bg-projector-divider" />
      <div className="tv-wall-title min-w-0 flex-1">
        <h1 data-long={title.length > LONG_TITLE} className="m-0 font-extrabold tracking-tight text-projector-text">{title}</h1>
        {event && <p className="tv-wall-event m-0 text-xs font-bold tracking-wide text-projector-muted">{event}</p>}
      </div>
      {progress && (
        <section className="tv-wall-progress flex flex-wrap items-center gap-5 min-[1600px]:gap-8" aria-label={t('progress.label')}>
          <dl className="m-0 flex gap-5 min-[1600px]:gap-8">
            <Figure label={td('progress.present')} value={progress.presentPlayers} />
            <Figure label={td('progress.playing')} value={progress.playingPlayers} />
          </dl>
          <Matches progress={progress} />
        </section>
      )}
      {pill && (
        <div className="tv-wall-page flex shrink-0 items-baseline gap-1.5 whitespace-nowrap" data-page={pill.page}>
          <span className="text-xs font-extrabold uppercase tracking-[0.12em] text-projector-muted">{t('projector.page')}</span>{' '}
          <span className="font-projector text-3xl font-extrabold leading-none tabular-nums text-projector-figure min-[1600px]:text-4xl">{t('projector.pageOf', pill)}</span>
        </div>
      )}
    </>
  );
}
