import './age-timeline.css';

import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { AlertTriangle, CircleAlert, Columns2, Combine, GitMerge, Link2, Lock, Plus, Rows2, SlidersHorizontal, Unlink2 } from 'lucide-react';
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
  type AgeSegment,
  type Lane,
  type TimelinePlayer,
} from './timeline-model';
import { applyRanges, closeGaps, edgeMove, rightAgeNeighbour, sexPartner, type BoundaryMode, type EdgeSide, type RangeChange } from './timeline-edit-model';

/** What the screen does with an edit made on the timeline (#1112); every call saves through the divisions API. */
export interface TimelineEditing {
  /** A save is running: nothing else can be edited until it ends. */
  busy: boolean;
  /** Linked (the default) or free boundaries (#1114, DIV-001 item 4); the card's age inputs follow the same mode. */
  mode: BoundaryMode;
  onMode: (mode: BoundaryMode) => void;
  onRanges: (changes: RangeChange[]) => void;
  /** The ranges a dragged edge would save, while it is dragged (null when no drag runs), so the cards follow it live. */
  onPreview?: (changes: RangeChange[] | null) => void;
  onGap: (gap: AgeSegment) => void;
  onSplitAge: (divisionId: string, axisMax: number) => void;
  onSplitSex: (divisionId: string) => void;
  onMergeAge: (leftId: string, rightId: string) => void;
  onMergeSex: (divisionId: string, partnerId: string) => void;
  onCloseGaps: (changes: RangeChange[]) => void;
}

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
  /** Editing on the track; without it the timeline only shows. */
  edit?: TimelineEditing;
}

/** The tooltip's width (the design's w-56) and how far it stays from the crosshair (owner's note on #1104: about 20 px). */
const TOOLTIP_WIDTH = 224;
const TOOLTIP_GAP = 20;
/** Pixels a handle must move before it counts as a drag (a tap saves nothing). */
const DRAG_THRESHOLD = 4;
/** DIV-001 item 11 (Default): the narrowest block, in percent of the track, that still shows its split buttons inside it. */
export const SPLITS_INSIDE_PCT = 8;
/** DIV-001 item 11 (Default): the narrowest block that still shows its name and count inside it. */
export const NAME_INSIDE_PCT = 5.2;

/** Vertical place of a lane in the track (design: 10 px padding, a 12 px gap between the two rows). */
function laneStyle(lane: Lane, dual: boolean): CSSProperties {
  if (!dual || lane === 'all') return { top: 10, bottom: 10 };
  return lane === 'M' ? { top: 10, bottom: 'calc(50% + 6px)' } : { top: 'calc(50% + 6px)', bottom: 10 };
}

/**
 * The age timeline of the Kategórie screen (#1111; DIV-001, DIV-002 items 1 and 4, DIV-003), ported from the
 * turnajový manažér design (`App.tsx`, the `#timeline` section): a track with hairlines and ticks, one block per
 * division, the age histogram and density line of the active players, Muži / Ženy lanes, a hover crosshair with a
 * tooltip, hatched gaps and the view-only max-age select. With `edit` (#1112) the admin drags edges (linked mode), splits,
 * merges at the seams, creates a division in a gap and closes the gaps; free mode comes with #1114.
 */
export function AgeTimeline({ divisions: saved, players, countOf, activeTotal, onSelect, edit }: AgeTimelineProps) {
  const { t } = useTranslation('divisions');
  const [maxAge, setMaxAge] = useState<number>(DEFAULT_MAX_AGE);
  // The age under the pointer (or chosen with the arrow keys) and the lane it is on: with two rows the tooltip names
  // only the divisions of that row's sex.
  const [hover, setHover] = useState<{ age: number; lane: Lane } | null>(null);
  const hoverAge = hover?.age ?? null;
  // A dragged edge (#1112): the ranges it would save and the edge's age, shown live until the pointer lets go.
  // `startX` and `moved`: a tap on a handle (no move past a few pixels) saves nothing.
  const [drag, setDrag] = useState<{ id: string; side: EdgeSide; changes: RangeChange[]; age: number; startX: number; moved: boolean } | null>(null);
  const [edgeNote, setEdgeNote] = useState<string | null>(null);
  // DIV-001 item 11: the narrow block whose floating bar a tap opened (a touch screen has no hover, and WebKit does not
  // focus a tapped button); hover and keyboard focus open it with CSS alone.
  const [barFor, setBarFor] = useState<string | null>(null);
  // DIV-001 item 11: a bar the admin closed with Escape stays hidden (also on hover and focus) until the pointer and the
  // focus have left its block, so content shown on hover or focus can be dismissed (WCAG 1.4.13).
  const [barDismissed, setBarDismissed] = useState<string | null>(null);
  const lastPointer = useRef<string | null>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const divisions = useMemo(() => (drag ? applyRanges(saved, drag.changes) : saved), [saved, drag]);
  const canEdit = edit !== undefined && !edit.busy;
  const onPreview = edit?.onPreview;
  const previewChanges = drag?.changes ?? null;
  useEffect(() => {
    onPreview?.(previewChanges);
  }, [onPreview, previewChanges]);
  // A tap or click anywhere outside the open bar's block closes it (DIV-001 item 11).
  useEffect(() => {
    if (barFor === null) return;
    const close = (event: Event) => {
      if (!(event.target instanceof Element && event.target.closest('[data-bar-open="true"]'))) setBarFor(null);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [barFor]);
  // A drag cut short by unmounting the timeline leaves no preview behind.
  useEffect(() => () => onPreview?.(null), [onPreview]);
  const gapFix = useMemo(() => (edit ? closeGaps(saved) : []), [edit, saved]);
  const selectId = useId();
  const gradientId = `${useId()}-density`;

  const colourOf = useMemo(() => new Map(saved.map((division, index) => [division.id, divisionColour(index)])), [saved]);
  // Ordered by the saved ranges: a drag must never move the dragged block in the page, or its handle loses the pointer
  // capture and the release never reaches it (#1304). With no drag the two are the same, so the tab order follows the axis.
  const blocks = useMemo(() => placeBlocks([...divisions], maxAge, saved), [divisions, maxAge, saved]);
  const histogram = useMemo(() => buildHistogram(players ?? [], maxAge), [players, maxAge]);
  const density = useMemo(() => densityPaths(histogram), [histogram]);
  const { gaps, overlaps } = useMemo(() => coverage(divisions, maxAge), [divisions, maxAge]);
  const ticks = useMemo(() => axisTicks(maxAge), [maxAge]);
  const dual = usesDualLanes(divisions);
  const playersKnown = players !== undefined;
  const sexShort = (sexRule: AdminDivision['sexRule']) => t(`timeline.sexShort.${sexRule}`);
  // A range that goes on past the visible axis reads "66–100+" (the design's "+" at the end of the axis).
  const rangeText = (min: number, max: number) => (max > maxAge ? t('timeline.rangeOpen', { min, max: maxAge }) : t('timeline.range', { min, max }));

  // A dragged edge snaps to the age boundary nearest the pointer: a left edge takes the age after it as its lower age,
  // a right edge the age before it as its upper age. Both handles of a shared seam therefore give the same result.
  function edgeTarget(clientX: number, side: EdgeSide): number {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    const boundary = Math.min(maxAge + 1, Math.max(0, Math.round(((clientX - rect.left) / rect.width) * (maxAge + 1))));
    return side === 'left' ? boundary : boundary - 1;
  }

  // An edge is dragged with the pointer captured on its handle; the save happens once, when the pointer lets go.
  function startDrag(event: PointerEvent<HTMLDivElement>, id: string, side: EdgeSide) {
    if (!canEdit) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const division = saved.find((d) => d.id === id)!;
    setHover(null);
    setEdgeNote(null);
    setDrag({ id, side, changes: [], age: side === 'left' ? division.minAge : Math.min(division.maxAge, maxAge), startX: event.clientX, moved: false });
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    if (!drag) return;
    if (!drag.moved && Math.abs(event.clientX - drag.startX) < DRAG_THRESHOLD) return;
    const move = edgeMove(edit?.mode ?? 'linked', saved, drag.id, drag.side, edgeTarget(event.clientX, drag.side), maxAge);
    if (!move) return;
    if (move.locked) {
      setEdgeNote(t('timeline.edit.lockedEdge'));
      return;
    }
    setDrag({ ...drag, changes: move.changes, age: move.age, moved: true });
  }

  // The release is read again from where the pointer lets go, so a last move not yet drawn is not lost.
  function endDrag(event: PointerEvent<HTMLDivElement>) {
    if (!drag) return;
    const moved = drag.moved || Math.abs(event.clientX - drag.startX) >= DRAG_THRESHOLD;
    if (!moved) {
      setDrag(null);
      // DIV-001 item 11: on a touch screen a narrow block is covered by its two 44 px edge handles, so a tap on a
      // handle that does not move opens the block's floating bar, as a tap on the block does.
      if (event.pointerType !== 'mouse' && blocks.some((block) => block.division.id === drag.id && block.widthPct < SPLITS_INSIDE_PCT)) setBarFor(drag.id);
      return;
    }
    const move = edgeMove(edit?.mode ?? 'linked', saved, drag.id, drag.side, edgeTarget(event.clientX, drag.side), maxAge);
    setDrag(null);
    if (move && !move.locked && move.changes.length > 0) edit?.onRanges(move.changes);
  }

  // The safety net (#1304): if the handle loses its capture before the release reaches it, the drag still ends. The
  // last valid preview is saved if the edge moved, as on release; otherwise nothing is saved. After a normal release
  // this finds no drag: the browser fires `lostpointercapture` after `pointerup`, and React has re-rendered by then.
  function lostCapture() {
    if (!drag) return;
    setDrag(null);
    if (drag.moved && drag.changes.length > 0) edit?.onRanges(drag.changes);
  }

  // DIV-001 item 4 with the keyboard: the arrow keys move a focused edge by one year, saved at once.
  function edgeKey(event: KeyboardEvent<HTMLDivElement>, id: string, side: EdgeSide) {
    const step = event.key === 'ArrowRight' || event.key === 'ArrowUp' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    if (!canEdit) return;
    const division = saved.find((d) => d.id === id)!;
    const from = side === 'left' ? division.minAge : Math.min(division.maxAge, maxAge);
    const move = edgeMove(edit?.mode ?? 'linked', saved, id, side, from + step, maxAge);
    if (!move) return;
    if (move.locked) {
      setEdgeNote(t('timeline.edit.lockedEdge'));
      return;
    }
    setEdgeNote(null);
    if (move.changes.length > 0) edit?.onRanges(move.changes);
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (drag) return;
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
        {edit && gapFix.length > 0 && (
          <button
            type="button"
            onClick={() => edit?.onCloseGaps(gapFix)}
            disabled={!canEdit}
            className="age-timeline-fix inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-md border px-3 text-xs font-medium"
          >
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t('timeline.edit.closeGaps')}</span>
          </button>
        )}
        {edit && (
          <div className="age-timeline-modes inline-flex rounded-md border border-border bg-background p-0.5" role="group" aria-label={t('timeline.mode.label')}>
            {(['linked', 'free'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={edit.mode === mode}
                onClick={() => edit.onMode(mode)}
                className={`age-timeline-mode inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded px-2.5 text-xs font-medium ${edit.mode === mode ? 'age-timeline-mode-on' : ''}`}
              >
                {mode === 'linked' ? <Link2 className="h-3.5 w-3.5" aria-hidden="true" /> : <Unlink2 className="h-3.5 w-3.5" aria-hidden="true" />}
                <span>{t(`timeline.mode.${mode}`)}</span>
              </button>
            ))}
          </div>
        )}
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

      {overlaps.length > 0 && (
        <p className="age-timeline-overlap-warning text-xs" role="status" data-testid="age-timeline-overlap-warning">
          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
          <span>
            {t('timeline.overlap.warning', {
              list: overlaps
                .map((overlap) =>
                  overlap.start === overlap.end
                    ? t('timeline.overlap.itemOne', { age: overlap.start, lane: t(`timeline.lane.${overlap.lane}`) })
                    : t('timeline.overlap.item', { min: overlap.start, max: overlap.end, lane: t(`timeline.lane.${overlap.lane}`) }),
                )
                .join(', '),
            })}
          </span>
        </p>
      )}

      {edgeNote && (
        <p className="age-timeline-note text-xs" role="status">
          {edgeNote}
        </p>
      )}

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
              ref={trackRef}
              data-testid="age-timeline-track"
              onPointerMove={onPointerMove}
              onPointerLeave={() => setHover(null)}
              onKeyDown={onKeyDown}
              onBlur={() => setHover(null)}
              tabIndex={0}
              role="group"
              aria-label={t('timeline.track')}
              className="age-timeline-track relative h-[268px] flex-1 select-none rounded-md border border-border bg-background"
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

              {/* Ages of a sex that no division covers (DIV-002 item 1: those players get no suggestion); with editing on, a
                  click creates a division over the gap (#1112). */}
              {gaps.map((gap) => {
                const label = t('timeline.gap', { min: gap.start, max: gap.end, lane: t(`timeline.lane.${gap.lane}`) });
                const widthPct = agePercent(gap.end - gap.start + 1, maxAge);
                const style = { left: `calc(${agePercent(gap.start, maxAge)}% + 1px)`, width: `calc(${widthPct}% - 2px)`, ...laneStyle(gap.lane, dual) };
                const content = (
                  <>
                    {canEdit && (
                      <span className="age-timeline-gap-text inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-semibold" aria-hidden="true">
                        <Plus className="h-3 w-3 shrink-0" />
                        {widthPct >= 11 && <span>{t('timeline.edit.newShort')}</span>}
                      </span>
                    )}
                    {widthPct >= 6 && (
                      <span className="age-timeline-gap-text truncate px-1 font-mono text-[10px] font-medium tabular-nums" aria-hidden="true">
                        {t('timeline.range', { min: gap.start, max: gap.end })}
                      </span>
                    )}
                    <span className="sr-only">{label}</span>
                  </>
                );
                // A gap button sits above the neighbours' edge handles (which keep their inner half), so a narrow gap stays clickable.
                const className = 'age-timeline-gap absolute z-[35] flex flex-col items-center justify-center gap-1 overflow-hidden rounded border border-dashed';
                return canEdit ? (
                  <button
                    key={`gap-${gap.lane}-${gap.start}`}
                    type="button"
                    data-testid="age-timeline-gap"
                    aria-label={t('timeline.edit.createInGap', { name: label })}
                    onClick={() => edit?.onGap(gap)}
                    className={`${className} age-timeline-gap-button`}
                    style={style}
                  >
                    {content}
                  </button>
                ) : (
                  <div key={`gap-${gap.lane}-${gap.start}`} data-testid="age-timeline-gap" className={`${className} pointer-events-none`} style={style}>
                    {content}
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
                // DIV-001 item 11 (Default): under 5.2 % the name and count leave the block, under 8 % the split buttons do;
                // both go to a small floating bar above the block, shown on hover, keyboard focus or a tap.
                const tiny = block.widthPct < NAME_INSIDE_PCT;
                const narrow = block.widthPct < SPLITS_INSIDE_PCT;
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
                // Editing (#1112): only a division still in the pool (DIV-003), and nothing while a save runs or an edge moves.
                const source = saved.find((d) => d.id === division.id)!;
                // The controls stay in place while a save runs (so the keyboard focus is kept); they only ignore input then.
                const editable = edit !== undefined && !block.locked;
                const dragging = drag?.id === division.id;
                const actions = editable && drag === null;
                const neighbour = actions ? rightAgeNeighbour(saved, source) : null;
                // One M/Ž seam button per pair, drawn from the men's block (it sits in the gap between the two rows).
                const partner = actions && dual && division.sexRule === 'male' && block.widthPct >= 8 ? sexPartner(saved, source) : null;
                const canSplitAge = actions && division.minAge < division.maxAge && division.minAge < maxAge;
                const canSplitSex = actions && division.sexRule === 'any';
                const floatSplits = narrow && (canSplitAge || canSplitSex);
                const floatBar = floatSplits || tiny;
                const barOpen = floatBar && barFor === division.id;
                const barAlign = block.leftPct < 8 ? 'age-timeline-float-start' : block.leftPct + block.widthPct > 92 ? 'age-timeline-float-end' : '';
                return (
                  <div
                    key={division.id}
                    data-testid={`age-timeline-block-${division.id}`}
                    data-locked={block.locked ? 'true' : undefined}
                    data-small={small ? 'true' : undefined}
                    data-bar-open={barOpen ? 'true' : undefined}
                    data-bar-dismissed={floatBar && barDismissed === division.id ? 'true' : undefined}
                    onKeyDown={(event) => {
                      if (event.key !== 'Escape' || !floatBar) return;
                      setBarFor(null);
                      setBarDismissed(division.id);
                    }}
                    onBlur={(event) => {
                      if (barDismissed === division.id && !event.currentTarget.contains(event.relatedTarget as Node | null)) setBarDismissed(null);
                    }}
                    onMouseLeave={(event) => {
                      if (barDismissed === division.id && !event.currentTarget.contains(document.activeElement)) setBarDismissed(null);
                    }}
                    className={`age-timeline-block group absolute rounded-md border ${block.locked ? 'age-timeline-block-locked' : ''} ${dragging ? 'age-timeline-block-active' : ''}`}
                    style={{
                      left: `calc(${block.leftPct}% + 1px)`,
                      width: `calc(${block.widthPct}% - 2px)`,
                      ...laneStyle(block.lane, dual),
                      ['--block-colour' as string]: colour,
                    }}
                  >
                    <button
                      type="button"
                      aria-label={label}
                      onPointerDown={(event) => {
                        lastPointer.current = event.pointerType;
                      }}
                      onClick={() => {
                        // A first tap on a narrow block opens its bar; the next tap (or a mouse click) opens the card.
                        const tapped = lastPointer.current === 'touch' || lastPointer.current === 'pen';
                        lastPointer.current = null;
                        if (floatBar && tapped && !barOpen) {
                          setBarFor(division.id);
                          return;
                        }
                        onSelect(division.id);
                      }}
                      className="age-timeline-block-main absolute inset-0 rounded-md"
                    />
                    <div className="pointer-events-none relative flex h-full w-full flex-col justify-between overflow-hidden px-3 py-2">
                      <div className="flex items-start justify-between gap-2" aria-hidden="true">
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
                        <div className="space-y-1.5">
                          {!narrow && (canSplitAge || canSplitSex) && (
                            <div className="age-timeline-actions pointer-events-auto flex items-center justify-center gap-1.5">
                              {canSplitSex && (
                                <button
                                  type="button"
                                  title={t('timeline.edit.splitSexTitle')}
                                  aria-label={t('timeline.edit.splitSexLabel', { name: division.name })}
                                  aria-disabled={canEdit ? undefined : true}
                                  onClick={() => canEdit && edit?.onSplitSex(division.id)}
                                  className="age-timeline-chip inline-flex items-center gap-1 whitespace-nowrap rounded border px-2 text-[10px] font-semibold"
                                >
                                  <Rows2 className="age-timeline-accent h-3 w-3 shrink-0" aria-hidden="true" />
                                  {block.widthPct >= 22 && <span aria-hidden="true">{t('timeline.edit.splitSex')}</span>}
                                </button>
                              )}
                              {canSplitAge && (
                                <button
                                  type="button"
                                  title={t('timeline.edit.splitAgeTitle')}
                                  aria-label={t('timeline.edit.splitAgeLabel', { name: division.name })}
                                  aria-disabled={canEdit ? undefined : true}
                                  onClick={() => canEdit && edit?.onSplitAge(division.id, maxAge)}
                                  className="age-timeline-chip inline-flex items-center gap-1 whitespace-nowrap rounded border px-2 text-[10px] font-semibold"
                                >
                                  <Columns2 className="age-timeline-accent h-3 w-3 shrink-0" aria-hidden="true" />
                                  {(division.sexRule === 'any' ? block.widthPct >= 22 : block.widthPct >= 14) && (
                                    <span aria-hidden="true">{t('timeline.edit.splitAge')}</span>
                                  )}
                                </button>
                              )}
                            </div>
                          )}
                          <div className="age-timeline-share-track h-[3px] w-full overflow-hidden rounded-full" aria-hidden="true">
                            <div className="age-timeline-share h-full rounded-full" style={{ width: `${Math.min(100, (pct ?? 0) * 2.2)}%` }} />
                          </div>
                        </div>
                      )}
                    </div>

                    {floatBar && (
                      <div className={`age-timeline-float ${barAlign}`} data-testid={`age-timeline-float-${division.id}`} data-open={barOpen ? 'true' : undefined}>
                        <div className="age-timeline-float-bar flex items-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-card px-1.5 py-1 shadow-lg">
                          {tiny && (
                            <span className="flex items-center gap-1.5 px-1" aria-hidden="true">
                              {block.locked && <Lock className="h-3 w-3 shrink-0 text-muted-foreground" />}
                              {small && <CircleAlert className="age-timeline-warning-text h-3 w-3 shrink-0" />}
                              <span className="text-xs font-bold leading-tight text-foreground">{division.name}</span>
                              <span className="font-mono text-xs font-bold tabular-nums text-foreground">{count ?? '–'}</span>
                            </span>
                          )}
                          {floatSplits && canSplitSex && (
                            <button
                              type="button"
                              title={t('timeline.edit.splitSexTitle')}
                              aria-label={t('timeline.edit.splitSexLabel', { name: division.name })}
                              aria-disabled={canEdit ? undefined : true}
                              onClick={() => canEdit && edit?.onSplitSex(division.id)}
                              className="age-timeline-chip inline-flex items-center gap-1 whitespace-nowrap rounded border px-2 text-[10px] font-semibold"
                            >
                              <Rows2 className="age-timeline-accent h-3 w-3 shrink-0" aria-hidden="true" />
                              <span aria-hidden="true">{t('timeline.edit.splitSex')}</span>
                            </button>
                          )}
                          {floatSplits && canSplitAge && (
                            <button
                              type="button"
                              title={t('timeline.edit.splitAgeTitle')}
                              aria-label={t('timeline.edit.splitAgeLabel', { name: division.name })}
                              aria-disabled={canEdit ? undefined : true}
                              onClick={() => canEdit && edit?.onSplitAge(division.id, maxAge)}
                              className="age-timeline-chip inline-flex items-center gap-1 whitespace-nowrap rounded border px-2 text-[10px] font-semibold"
                            >
                              <Columns2 className="age-timeline-accent h-3 w-3 shrink-0" aria-hidden="true" />
                              <span aria-hidden="true">{t('timeline.edit.splitAge')}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    {partner && (
                      <button
                        type="button"
                        title={t('timeline.edit.mergeSexTitle')}
                        aria-label={t('timeline.edit.mergeSexLabel', { a: division.name, b: partner.name })}
                        aria-disabled={canEdit ? undefined : true}
                        onClick={() => canEdit && edit?.onMergeSex(division.id, partner.id)}
                        className={`age-timeline-seam absolute left-1/2 z-40 inline-flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded border px-2 text-[10px] font-semibold ${
                          division.sexRule === 'male' ? 'age-timeline-seam-below' : 'age-timeline-seam-above'
                        }`}
                      >
                        <Combine className="h-3 w-3 shrink-0" aria-hidden="true" />
                        {block.widthPct >= 14 && <span aria-hidden="true">{t('timeline.edit.mergeSex')}</span>}
                      </button>
                    )}

                    {neighbour && (
                      <button
                        type="button"
                        title={t('timeline.edit.mergeAgeTitle')}
                        aria-label={t('timeline.edit.mergeAgeLabel', { a: division.name, b: neighbour.name })}
                        aria-disabled={canEdit ? undefined : true}
                        onClick={() => canEdit && edit?.onMergeAge(division.id, neighbour.id)}
                        className={`age-timeline-seam age-timeline-seam-age absolute top-1/2 z-50 inline-flex -translate-y-1/2 items-center justify-center rounded-full border ${
                          // #1339: on a touch screen the button leaves the block (above it, or below on the Ženy lane), so it never covers a narrow block.
                          block.lane === 'F' ? 'age-timeline-seam-age-below' : 'age-timeline-seam-age-above'
                        }`}
                      >
                        <GitMerge className="h-3 w-3" aria-hidden="true" />
                      </button>
                    )}

                    {editable &&
                      (['left', 'right'] as const).map((side) => (
                        <div
                          key={side}
                          role="slider"
                          tabIndex={0}
                          data-testid={`age-timeline-edge-${division.id}-${side}`}
                          aria-label={t(side === 'left' ? 'timeline.edit.edgeMin' : 'timeline.edit.edgeMax', { name: division.name })}
                          aria-valuemin={side === 'left' ? 0 : division.minAge}
                          aria-valuemax={side === 'left' ? division.maxAge : Math.max(maxAge, division.maxAge)}
                          aria-valuenow={side === 'left' ? division.minAge : division.maxAge}
                          aria-disabled={canEdit ? undefined : true}
                          onPointerDown={(event) => startDrag(event, division.id, side)}
                          onPointerMove={moveDrag}
                          onPointerUp={endDrag}
                          onPointerCancel={() => setDrag(null)}
                          onLostPointerCapture={lostCapture}
                          onKeyDown={(event) => edgeKey(event, division.id, side)}
                          // #1339: on a touch screen a narrow block's own handles sit above its neighbours' (z 31), so a tap inside it reaches it.
                          className={`age-timeline-edge absolute bottom-0 top-0 z-30 ${narrow ? 'age-timeline-edge-narrow' : ''} flex cursor-ew-resize touch-none items-center justify-center ${
                            side === 'left' ? 'age-timeline-edge-left' : 'age-timeline-edge-right'
                          }`}
                        >
                          <div className={`age-timeline-edge-line h-full w-[2px] ${dragging && drag?.side === side ? 'age-timeline-edge-line-active' : ''}`} />
                        </div>
                      ))}
                  </div>
                );
              })}

              {/* Ages of a sex that two divisions cover (free mode, DIV-001 item 4): hatched, with a label when wide enough. */}
              {overlaps.map((overlap) => {
                const widthPct = agePercent(overlap.end - overlap.start + 1, maxAge);
                return (
                  <div
                    key={`overlap-${overlap.lane}-${overlap.start}`}
                    data-testid="age-timeline-overlap"
                    aria-hidden="true"
                    className="age-timeline-overlap pointer-events-none absolute z-[34] rounded border"
                    style={{ left: `${agePercent(overlap.start, maxAge)}%`, width: `${widthPct}%`, ...laneStyle(overlap.lane, dual) }}
                  >
                    {widthPct >= 6 && <span className="age-timeline-overlap-label absolute left-1/2 top-1 -translate-x-1/2 whitespace-nowrap rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold">{t('timeline.overlap.label')}</span>}
                  </div>
                );
              })}

              {drag && (
                <div className="age-timeline-snap pointer-events-none absolute bottom-0 top-0 z-[60] w-[2px]" style={{ left: `${agePercent(drag.side === 'left' ? drag.age : drag.age + 1, maxAge)}%` }}>
                  <div
                    data-testid="age-timeline-readout"
                    className={`age-timeline-readout absolute -top-[30px] whitespace-nowrap rounded border px-2.5 py-0.5 font-mono text-xs font-bold tabular-nums text-foreground shadow-lg ${
                      drag.age < 8 ? 'left-0' : drag.age > maxAge - 8 ? 'right-0' : 'left-1/2 -translate-x-1/2'
                    }`}
                  >
                    {t('timeline.edit.readout', { age: drag.age })}
                  </div>
                </div>
              )}

              {hoverAge !== null && hoveredBin && !drag && (
                <>
                  <div className="age-timeline-crosshair pointer-events-none absolute bottom-0 top-0 z-[60] w-px" style={{ left: `${hoverPct}%` }} />
                  <div
                    role="tooltip"
                    aria-live="polite"
                    data-testid="age-timeline-tooltip"
                    className="pointer-events-none absolute top-2.5 z-[60] w-56 rounded-md border border-border bg-card px-3 py-2.5 shadow-xl"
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
