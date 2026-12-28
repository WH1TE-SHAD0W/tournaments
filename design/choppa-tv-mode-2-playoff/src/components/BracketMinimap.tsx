import React from 'react';
import {
  KnockoutBracketState,
  MatchStatus,
  PlayoffSlideDescriptor,
} from '../types/tournament';
import { getRoundName, getShortRoundName } from '../data/initialPlayoff';

interface BracketMinimapProps {
  bracket: KnockoutBracketState;
  activeSlide: PlayoffSlideDescriptor;
  allPlayoffSlides: PlayoffSlideDescriptor[];
  onSelectPlayoffSlice: (sliceIndex: number) => void;
  compact?: boolean;
}

export const BracketMinimap: React.FC<BracketMinimapProps> = ({
  bracket,
  activeSlide,
  allPlayoffSlides,
  onSelectPlayoffSlice,
  compact = false,
}) => {
  const numRounds = bracket.rounds.length;
  const firstRoundMatches = bracket.rounds[0]?.length ?? 4;

  // SVG coordinate space — crisp vector tree of the full 8 / 16 / 32 bracket
  const svgW = 240;
  const svgH = compact ? 220 : 360;
  const padX = 10;
  const padTop = 24;
  const padBottom = 10;
  const usableW = svgW - padX * 2;
  const usableH = svgH - padTop - padBottom;

  const colStep = usableW / numRounds;
  const nodeW = Math.max(18, Math.min(34, colStep * 0.68));

  const getNodeRect = (rIdx: number, mIdx: number) => {
    const matchesInRound = bracket.rounds[rIdx].length;
    const slotH = usableH / matchesInRound;
    const nodeH = Math.max(
      firstRoundMatches >= 16 ? 10 : 14,
      Math.min(26, slotH * 0.62)
    );
    const x = padX + rIdx * colStep + (colStep - nodeW) / 2;
    const centerY = padTop + slotH * (mIdx + 0.5);
    const y = centerY - nodeH / 2;
    return { x, y, w: nodeW, h: nodeH, centerY };
  };

  // Compute the blazing orange highlight box framing the active 4 left matches + 2 next-round matches
  const anchorR = activeSlide.anchorRoundIndex;
  const nextR = Math.min(numRounds - 1, anchorR + 1);
  const startM = activeSlide.startMatchIndex;
  const endM = Math.min(
    bracket.rounds[anchorR].length - 1,
    startM + activeSlide.matchCount - 1
  );

  const firstRect = getNodeRect(anchorR, startM);
  const lastRect = getNodeRect(anchorR, endM);
  const nextEndRect = getNodeRect(nextR, Math.floor(endM / 2));

  const frameX = firstRect.x - 5;
  const frameY = firstRect.y - 5;
  const frameW = nextEndRect.x + nextEndRect.w + 5 - frameX;
  const frameH = lastRect.y + lastRect.h + 5 - frameY;

  const isHighlightedNode = (rIdx: number, mIdx: number) => {
    if (rIdx === anchorR) {
      return mIdx >= startM && mIdx <= endM;
    }
    if (rIdx === nextR && nextR !== anchorR) {
      const nextStart = Math.floor(startM / 2);
      const nextEnd = Math.floor(endM / 2);
      return mIdx >= nextStart && mIdx <= nextEnd;
    }
    return false;
  };

  const activeRoundName = getRoundName(bracket.rounds[anchorR]?.length ?? 4);
  const rangeStart = startM + 1;
  const rangeEnd = endM + 1;
  const totalInActiveRound = bracket.rounds[anchorR]?.length ?? 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border-[3px] border-slate-500 bg-white dark:border-[#5A6B88] dark:bg-[#0D1119]">
      {/* Minimap Header */}
      <div className="shrink-0 border-b-2 border-slate-300 px-2.5 py-1.5 dark:border-[#2C364A]">
        <div className="flex items-center justify-between gap-1 leading-none">
          <span className="font-display text-base xl:text-xl font-extrabold uppercase tracking-wide text-slate-700 dark:text-[#CBD5E1]">
            Pavúk {bracket.size}
          </span>
          <span className="font-display text-lg xl:text-2xl font-extrabold tabular-nums text-[#D94E00] dark:text-[#FF922B]">
            {activeSlide.sliceIndex + 1}/{activeSlide.totalSlices}
          </span>
        </div>
        <div className="mt-0.5 flex items-baseline justify-between gap-1 leading-none">
          <span className="font-display text-lg xl:text-2xl font-extrabold uppercase text-slate-950 dark:text-white truncate">
            {activeRoundName}
          </span>
          <span className="font-mono text-xs xl:text-sm font-extrabold tabular-nums text-slate-600 dark:text-[#CBD5E1] whitespace-nowrap">
            {rangeStart}–{rangeEnd}
          </span>
        </div>
      </div>

      {/* Full-Tree Vector Thumbnail */}
      <div className="relative min-h-0 flex-1 px-2 py-2 flex items-center justify-center">
        <svg
          viewBox={`0 0 ${svgW} ${svgH}`}
          className="h-full w-full max-h-full"
          role="img"
          aria-label={`Prehľad ${bracket.size}-členného pavúka, zobrazené zápasy ${rangeStart} až ${rangeEnd} v kole ${activeRoundName}`}
        >
          {/* Round column short labels */}
          {bracket.rounds.map((round, rIdx) => {
            const x = padX + rIdx * colStep + colStep / 2;
            const isActiveCol = rIdx === anchorR || rIdx === nextR;
            return (
              <text
                key={`hdr-${rIdx}`}
                x={x}
                y={14}
                textAnchor="middle"
                className={`font-mono text-[9px] font-extrabold ${
                  isActiveCol
                    ? 'fill-[#FF6B00]'
                    : 'fill-slate-400 dark:fill-[#7A879E]'
                }`}
              >
                {getShortRoundName(round.length)}
              </text>
            );
          })}

          {/* Connector Lines across full bracket */}
          {bracket.rounds.slice(0, -1).map((round, rIdx) =>
            round.map((_, mIdx) => {
              const src = getNodeRect(rIdx, mIdx);
              const dst = getNodeRect(rIdx + 1, Math.floor(mIdx / 2));
              const midX = (src.x + src.w + dst.x) / 2;
              const activePath =
                isHighlightedNode(rIdx, mIdx) &&
                isHighlightedNode(rIdx + 1, Math.floor(mIdx / 2));
              return (
                <path
                  key={`line-${rIdx}-${mIdx}`}
                  d={`M ${src.x + src.w} ${src.centerY} H ${midX} V ${dst.centerY} H ${dst.x}`}
                  fill="none"
                  stroke={activePath ? '#FF6B00' : '#334155'}
                  strokeWidth={activePath ? 2.2 : 1.1}
                  opacity={activePath ? 1 : 0.7}
                />
              );
            })
          )}

          {/* Active Viewport Highlight Box */}
          <rect
            x={frameX}
            y={frameY}
            width={frameW}
            height={frameH}
            rx={6}
            fill="#FF7A00"
            fillOpacity={0.22}
            stroke="#FF7A00"
            strokeWidth={3.5}
          />

          {/* Clickable Hit Areas for every 4-match slice in the active round */}
          {allPlayoffSlides.map((slice) => {
            const rTop = getNodeRect(slice.anchorRoundIndex, slice.startMatchIndex);
            const rBot = getNodeRect(
              slice.anchorRoundIndex,
              Math.min(
                bracket.rounds[slice.anchorRoundIndex].length - 1,
                slice.startMatchIndex + slice.matchCount - 1
              )
            );
            const rNext = getNodeRect(
              Math.min(numRounds - 1, slice.anchorRoundIndex + 1),
              Math.floor(slice.startMatchIndex / 2)
            );
            return (
              <rect
                key={`hit-${slice.id}`}
                x={rTop.x - 4}
                y={rTop.y - 4}
                width={rNext.x + rNext.w + 8 - (rTop.x - 4)}
                height={rBot.y + rBot.h + 8 - (rTop.y - 4)}
                rx={5}
                fill="transparent"
                className="cursor-pointer"
                onClick={() => onSelectPlayoffSlice(slice.sliceIndex)}
              >
                <title>Prejsť na {slice.label}</title>
              </rect>
            );
          })}

          {/* Match Nodes */}
          {bracket.rounds.map((round, rIdx) =>
            round.map((match, mIdx) => {
              const rect = getNodeRect(rIdx, mIdx);
              const highlighted = isHighlightedNode(rIdx, mIdx);
              const finished = match.status === MatchStatus.FINISHED;
              const live = match.status === MatchStatus.LIVE;

              let fill = '#1E2636';
              let stroke = '#475569';

              if (highlighted) {
                fill = live ? '#10B981' : '#FF7A00';
                stroke = '#FFFFFF';
              } else if (live) {
                fill = '#059669';
                stroke = '#34D399';
              } else if (finished) {
                fill = '#334155';
                stroke = '#64748B';
              }

              return (
                <rect
                  key={match.id}
                  x={rect.x}
                  y={rect.y}
                  width={rect.w}
                  height={rect.h}
                  rx={2.5}
                  fill={fill}
                  stroke={stroke}
                  strokeWidth={highlighted ? 1.8 : 0.9}
                  className="pointer-events-none"
                />
              );
            })
          )}
        </svg>
      </div>

      {/* Interactive Slice Selector Strip */}
      {allPlayoffSlides.length > 1 && (
        <div className="shrink-0 border-t-2 border-slate-300 px-2 py-1.5 dark:border-[#2C364A]">
          <div className="grid grid-cols-4 gap-1">
            {allPlayoffSlides.map((slice) => {
              const active = slice.sliceIndex === activeSlide.sliceIndex;
              return (
                <button
                  key={slice.id}
                  type="button"
                  onClick={() => onSelectPlayoffSlice(slice.sliceIndex)}
                  aria-label={`Zobraziť časť ${slice.sliceIndex + 1} z ${slice.totalSlices}`}
                  className={`h-8 rounded-md font-display text-base xl:text-lg font-extrabold tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF7A00] ${
                    active
                      ? 'bg-[#FF7A00] text-[#050608]'
                      : 'border border-slate-400 bg-slate-100 text-slate-800 hover:border-[#FF7A00] dark:border-[#3E4C66] dark:bg-[#151B27] dark:text-[#E2E8F0]'
                  }`}
                >
                  {slice.sliceIndex + 1}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
