import './age-timeline.css';

import { useId, useMemo, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { CircleAlert, Lock, SlidersHorizontal } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { isTooSmall, type AdminDivision } from './divisions-model';
import {
  DEFAULT_MAX_AGE,
  MAX_AGE_OPTIONS,
  ageAtPointer,
  agePercent,
  axisTicks,
  buildHistogram,
  coverage,
  coveringDivisions,
  densityPaths,
  divisionColour,
  placeBlocks,
  sharePercent,
  usesDualLanes,
  type Lane,
  type TimelinePlayer,
} from './timeline-model';

interface AgeTimelineProps {
  /** The divisions in the screen's order; a division's place in it gives its colour. */
  divisions: readonly AdminDivision[];
  /** Active pool players' ages and sexes; undefined while they load or when they failed. */
  players: readonly TimelinePlayer[] | undefined;
  /** The active players of a division, or undefined when the count is not known (loading, failed, settling). */
  countOf: (divisionId: string) => number | undefined;
  /** Every active player of the tournament (with or without an age): the base of a division's share. */
  activeTotal: number;
  /** Clicking a block takes the admin to the division's card. */
  onSelect: (divisionId: string) => void;
}

/** The tooltip's width (the design's w-56) and how far it stays from the crosshair (owner's note on #1104: about 20 px). */
const TOOLTIP_WIDTH = 224;
const TOOLTIP_GAP = 20;

/** Vertical place of a lane in the track (design: 10 px padding, a 12 px gap between the two rows). */
function laneStyle(lane: Lane, dual: boolean): CSSProperties {
  if (!dual || lane === 'all') return { top: 10, bottom: 10 };
  return lane === 'M' ? { top: 10, bottom: 'calc(50% + 6px)' } : { top: 'calc(50% + 6px)', bottom: 10 };
}

/**
 * The age timeline of the Kategórie screen (#1111; DIV-001, DIV-002 items 1 and 4, DIV-003), ported from the
 * turnajový manažér design (`App.tsx`, the `#timeline` section): a track with hairlines and ticks, one block per
 * division, the age histogram and density line of the active players, Muži / Ženy lanes, a hover crosshair with a
 * tooltip, hatched gaps and the view-only max-age select. Editing on the track comes with #1112 and #1114.
 */
export function AgeTimeline({ divisions, players, countOf, activeTotal, onSelect }: AgeTimelineProps) {
  const { t } = useTranslation('divisions');
  const [maxAge, setMaxAge] = useState<number>(DEFAULT_MAX_AGE);
  // The age under the pointer (or chosen with the arrow keys) and the lane it is on: with two rows the tooltip names
  // only the divisions of that row's sex.
  const [hover, setHover] = useState<{ age: number; lane: Lane } | null>(null);
  const hoverAge = hover?.age ?? null;
  const selectId = useId();
  const gradientId = `${useId()}-density`;

  const colourOf = useMemo(() => new Map(divisions.map((division, index) => [division.id, divisionColour(index)])), [divisions]);
  const blocks = useMemo(() => placeBlocks([...divisions], maxAge), [divisions, maxAge]);
  const histogram = useMemo(() => buildHistogram(players ?? [], maxAge), [players, maxAge]);
  const density = useMemo(() => densityPaths(histogram), [histogram]);
  const { gaps } = useMemo(() => coverage(divisions, maxAge), [divisions, maxAge]);
  const ticks = useMemo(() => axisTicks(maxAge), [maxAge]);
  const dual = usesDualLanes(divisions);
  const playersKnown = players !== undefined;
  const sexShort = (sexRule: AdminDivision['sexRule']) => t(`timeline.sexShort.${sexRule}`);
  // A range that goes on past the visible axis reads "66–100+" (the design's "+" at the end of the axis).
  const rangeText = (min: number, max: number) => (max > maxAge ? t('timeline.rangeOpen', { min, max: maxAge }) : t('timeline.range', { min, max }));

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const lane: Lane = !dual ? 'all' : event.clientY - rect.top < rect.height / 2 ? 'M' : 'F';
    setHover({ age: ageAtPointer(event.clientX - rect.left, rect.width, maxAge), lane });
  }

  // Keyboard reach for the histogram and the tooltip: the track takes the focus and the arrow keys move the age.
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget) return;
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : event.key === 'PageUp' ? 10 : event.key === 'PageDown' ? -10 : 0;
    if (event.key === 'Escape') return setHover(null);
    if (step === 0) return;
    event.preventDefault();
    setHover((current) => ({ age: Math.min(maxAge, Math.max(0, (current?.age ?? -step) + step)), lane: 'all' }));
  }

  const hoveredBin = hoverAge === null ? null : histogram.bins[hoverAge] ?? null;
  const hoverPct = hoverAge === null ? 0 : agePercent(hoverAge + 0.5, maxAge);
  const hovered =
    hover === null
      ? []
      : coveringDivisions(divisions, hover.age).filter(
          (division) => hover.lane === 'all' || division.sexRule === 'any' || (hover.lane === 'M') === (division.sexRule === 'male'),
        );

  return (
    <section className="age-timeline rounded-lg border border-border bg-card p-4 sm:p-6" aria-label={t('timeline.label')}>
      <div className="mb-1 flex flex-wrap items-center justify-end gap-2.5">
        <label
          htmlFor={selectId}
          className="inline-flex min-h-11 items-center gap-2 rounded-md border border-border bg-background px-3 text-xs text-muted-foreground"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="whitespace-nowrap">{t('timeline.maxAge')}</span>
          <select
            id={selectId}
            value={maxAge}
            onChange={(event) => {
              setHover(null);
              setMaxAge(Number(event.target.value));
            }}
            className="min-h-11 bg-transparent font-mono font-semibold text-foreground outline-none"
          >
            {MAX_AGE_OPTIONS.map((value) => (
              <option key={value} value={value} className="bg-card text-foreground">
                {value}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* The runway above the track is kept for the drag readout of #1112; on a phone the track scrolls sideways. */}
      <div className="age-timeline-scroll relative overflow-x-auto pb-1 pt-9">
        <div className="min-w-[720px]">
          <div className="flex items-stretch gap-2">
            {dual && (
              <div className="flex w-11 shrink-0 select-none flex-col justify-between py-2.5 text-right font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground" aria-hidden="true">
                <div className="flex h-[calc(50%-6px)] items-center justify-end pr-1">{t('timeline.laneMen')}</div>
                <div className="flex h-[calc(50%-6px)] items-center justify-end pr-1">{t('timeline.laneWomen')}</div>
              </div>
            )}

            <div
              data-testid="age-timeline-track"
              onPointerMove={onPointerMove}
              onPointerLeave={() => setHover(null)}
              onKeyDown={onKeyDown}
              onBlur={() => setHover(null)}
              tabIndex={0}
              role="group"
              aria-label={t('timeline.track')}
              className="relative h-[268px] flex-1 select-none overflow-visible rounded-md border border-border bg-background"
            >
              {ticks.map((tick) =>
                tick === 0 || tick === maxAge ? null : (
                  <div key={`grid-${tick}`} className="age-timeline-hairline pointer-events-none absolute bottom-0 top-0 w-px" style={{ left: `${agePercent(tick, maxAge)}%` }} />
                ),
              )}

              {/* The age histogram of the active players, one bar per year. */}
              <div className="pointer-events-none absolute inset-x-0 bottom-0 top-2 flex items-end" aria-hidden="true">
                {histogram.bins.map((bin) => (
                  <div key={bin.age} className="flex h-full flex-1 items-end px-[0.5px]">
                    <div
                      className={`w-full rounded-t-[1px] ${hoverAge === bin.age ? 'age-timeline-bar-hover' : 'age-timeline-bar'}`}
                      style={{ height: `${bin.count > 0 ? Math.max(4, (bin.count / histogram.maxBin) * 86) : 0}%` }}
                    />
                  </div>
                ))}
              </div>

              {/* The smoothed density line. */}
              <svg viewBox="0 0 1000 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true">
                <defs>
                  <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--primary)" stopOpacity="0.16" />
                    <stop offset="100%" stopColor="var(--primary)" stopOpacity="0" />
                  </linearGradient>
                </defs>
                {playersKnown && histogram.total > 0 && (
                  <>
                    <path d={density.area} fill={`url(#${gradientId})`} />
                    <path d={density.line} fill="none" stroke="var(--primary)" strokeOpacity="0.45" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
                  </>
                )}
              </svg>

              {dual && <div className="age-timeline-hairline pointer-events-none absolute inset-x-0 top-1/2 h-px" />}

              {/* Ages of a sex that no division covers (DIV-002 item 1: those players get no suggestion). */}
              {gaps.map((gap) => {
                const label = t('timeline.gap', { min: gap.start, max: gap.end, lane: t(`timeline.lane.${gap.lane}`) });
                const widthPct = agePercent(gap.end - gap.start + 1, maxAge);
                return (
                  <div
                    key={`gap-${gap.lane}-${gap.start}`}
                    data-testid="age-timeline-gap"
                    className="age-timeline-gap pointer-events-none absolute z-[5] flex flex-col items-center justify-center gap-1 overflow-hidden rounded border border-dashed"
                    style={{ left: `calc(${agePercent(gap.start, maxAge)}% + 1px)`, width: `calc(${widthPct}% - 2px)`, ...laneStyle(gap.lane, dual) }}
                  >
                    {widthPct >= 6 && (
                      <span className="age-timeline-gap-text truncate px-1 font-mono text-[10px] font-medium tabular-nums" aria-hidden="true">
                        {t('timeline.range', { min: gap.start, max: gap.end })}
                      </span>
                    )}
                    <span className="sr-only">{label}</span>
                  </div>
                );
              })}

              {blocks.map((block) => {
                const { division } = block;
                const colour = colourOf.get(division.id) ?? divisionColour(0);
                const count = countOf(division.id);
                const pct = count === undefined ? undefined : sharePercent(count, activeTotal);
                // DIV-002 item 4: a division in the pool with fewer than 3 active players is flagged.
                const small = count !== undefined && !block.locked && isTooSmall(count);
                const compact = block.widthPct < 10;
                const tiny = block.widthPct < 5.2;
                const range = rangeText(division.minAge, division.maxAge);
                const label = [
                  division.name,
                  range,
                  t(`screen.sex.${division.sexRule}`),
                  count === undefined ? t('timeline.countUnknown') : t('timeline.countShare', { players: t('screen.playersCount', { count }), pct: pct ?? 0 }),
                  small ? t('timeline.small') : null,
                  block.locked ? t('timeline.locked') : null,
                ]
                  .filter(Boolean)
                  .join(', ');
                return (
                  <button
                    key={division.id}
                    type="button"
                    data-testid={`age-timeline-block-${division.id}`}
                    data-locked={block.locked ? 'true' : undefined}
                    data-small={small ? 'true' : undefined}
                    aria-label={label}
                    onClick={() => onSelect(division.id)}
                    className={`age-timeline-block group absolute z-10 flex flex-col justify-between overflow-hidden rounded-md border text-left ${block.locked ? 'age-timeline-block-locked' : ''}`}
                    style={{
                      left: `calc(${block.leftPct}% + 1px)`,
                      width: `calc(${block.widthPct}% - 2px)`,
                      ...laneStyle(block.lane, dual),
                      ['--block-colour' as string]: colour,
                    }}
                  >
                    <div className="flex h-full w-full flex-col justify-between overflow-hidden px-3 py-2" aria-hidden="true">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          {!tiny && (
                            <div className="flex items-center gap-1.5">
                              {block.locked && <Lock className="h-3 w-3 shrink-0 text-muted-foreground" />}
                              {small && <CircleAlert className="age-timeline-warning-text h-3 w-3 shrink-0" />}
                              <span className="truncate text-xs font-bold leading-tight text-foreground sm:text-[13px]">{division.name}</span>
                              {!compact && <span className="age-timeline-colour-text shrink-0 font-mono text-[10px] font-semibold">{sexShort(division.sexRule)}</span>}
                            </div>
                          )}
                          {!compact && <div className="mt-0.5 truncate font-mono text-[11px] tabular-nums text-muted-foreground">{range}</div>}
                        </div>
                        {!tiny && (
                          <div className="shrink-0 text-right tabular-nums leading-tight">
                            <div className="text-sm font-bold text-foreground sm:text-base">{count ?? '–'}</div>
                            {!compact && pct !== undefined && <div className="font-mono text-[10px] text-muted-foreground">{t('timeline.pct', { pct })}</div>}
                          </div>
                        )}
                      </div>
                      {!tiny && (
                        <div className="age-timeline-share-track h-[3px] w-full overflow-hidden rounded-full">
                          <div className="age-timeline-share h-full rounded-full" style={{ width: `${Math.min(100, (pct ?? 0) * 2.2)}%` }} />
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}

              {hoverAge !== null && hoveredBin && (
                <>
                  <div className="age-timeline-crosshair pointer-events-none absolute bottom-0 top-0 z-30 w-px" style={{ left: `${hoverPct}%` }} />
                  <div
                    role="tooltip"
                    aria-live="polite"
                    data-testid="age-timeline-tooltip"
                    className="pointer-events-none absolute top-2.5 z-30 w-56 rounded-md border border-border bg-card px-3 py-2.5 shadow-xl"
                    style={{
                      left: hoverPct > 64 ? `calc(${hoverPct}% - ${TOOLTIP_WIDTH + TOOLTIP_GAP}px)` : `calc(${hoverPct}% + ${TOOLTIP_GAP}px)`,
                    }}
                  >
                    <div className="flex items-baseline justify-between gap-2 border-b border-border pb-1.5">
                      <span className="text-sm font-bold tabular-nums text-foreground">{hoverAge === maxAge ? t('timeline.tooltip.ageOpen', { age: hoverAge }) : t('timeline.tooltip.age', { age: hoverAge })}</span>
                      <span className="age-timeline-accent font-mono text-xs font-semibold tabular-nums">{t('screen.playersCount', { count: hoveredBin.count })}</span>
                    </div>
                    <div className="mt-1.5 space-y-1 text-[11px] tabular-nums text-muted-foreground">
                      <div className="flex justify-between">
                        <span>{t('timeline.tooltip.sexes')}</span>
                        <span className="font-mono text-foreground">{t('timeline.tooltip.sexCounts', { men: hoveredBin.countM, women: hoveredBin.countF })}</span>
                      </div>
                      <div className="flex justify-between">
                        <span>{t('timeline.tooltip.cumulative')}</span>
                        <span className="font-mono text-foreground">
                          {t('timeline.tooltip.cumulativeValue', { count: hoveredBin.cumulative, total: histogram.total, pct: sharePercent(hoveredBin.cumulative, histogram.total) })}
                        </span>
                      </div>
                      <div className="pt-1 text-[11px]">
                        {hovered.length === 0 ? (
                          <span className="age-timeline-warning-text font-medium">{t('timeline.tooltip.gap')}</span>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {hovered.map((division) => (
                              <span key={division.id} className="inline-flex items-center gap-1 font-medium text-foreground">
                                <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ backgroundColor: colourOf.get(division.id) }} />
                                {division.name}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>

          <div className={`relative mt-2 h-5 select-none font-mono text-[11px] tabular-nums text-muted-foreground ${dual ? 'ml-[52px]' : ''}`} aria-hidden="true">
            {ticks.map((tick) => (
              <span
                key={`tick-${tick}`}
                className={`absolute top-0 ${tick === 0 ? 'translate-x-0' : tick === maxAge ? '-translate-x-full' : '-translate-x-1/2'}`}
                style={{ left: `${tick === maxAge ? 100 : agePercent(tick, maxAge)}%` }}
              >
                {tick}
              </span>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
