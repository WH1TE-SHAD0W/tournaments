import React from 'react';
import {
  EyeOff,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  SlidersHorizontal,
  Sun,
  Moon,
} from 'lucide-react';
import { TablesPerPage, TournamentMeta, WallTheme } from '../types/tournament';

interface BottomControlBarProps {
  meta: TournamentMeta;
  isPlaying: boolean;
  onTogglePlay: () => void;
  currentPage: number;
  totalPages: number;
  onSelectPage: (page: number) => void;
  pageDuration: number;
  secondsRemaining: number;
  onAdjustDuration: (delta: number) => void;
  density: TablesPerPage;
  onChangeDensity: (density: TablesPerPage) => void;
  wallTheme: WallTheme;
  onToggleTheme: () => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  onHideControls: () => void;
  onOpenTournamentPanel: () => void;
}

export const BottomControlBar: React.FC<BottomControlBarProps> = ({
  meta,
  isPlaying,
  onTogglePlay,
  currentPage,
  totalPages,
  onSelectPage,
  pageDuration,
  secondsRemaining,
  onAdjustDuration,
  density,
  onChangeDensity,
  wallTheme,
  onToggleTheme,
  isFullscreen,
  onToggleFullscreen,
  onHideControls,
  onOpenTournamentPanel,
}) => {
  const elapsedRatio =
    pageDuration > 0
      ? Math.min(100, Math.max(0, ((pageDuration - secondsRemaining) / pageDuration) * 100))
      : 0;

  return (
    <footer className="w-full shrink-0 border-t-2 border-slate-300 bg-white px-3.5 py-1.5 xl:px-5 dark:border-[#242B38] dark:bg-[#090C11]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Left: Quiet Brand & Event Footer */}
        <div className="hidden xl:flex items-center gap-3 text-xs font-extrabold tracking-wider uppercase text-slate-600 dark:text-[#9AA6BA] whitespace-nowrap shrink-0">
          <span className="text-slate-950 dark:text-white">
            CHOPPA<span className="text-[#FF6B00]">.</span>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {meta.eventCode} · {meta.yearCode}
          </span>
        </div>

        {/* Center: Playback, Pages, Timing & Weak-Projector Controls */}
        <div className="flex flex-wrap items-center gap-3 xl:gap-4">
          {/* Play / Pause */}
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pozastaviť prepínanie strán' : 'Spustiť prepínanie strán'}
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border-2 border-slate-300 bg-slate-100 text-slate-950 transition-colors hover:border-[#FF6B00] hover:text-[#D94E00] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00] dark:border-[#2E3747] dark:bg-[#131822] dark:text-white dark:hover:border-[#FF7A1A]"
          >
            {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 ml-0.5" />}
          </button>

          {/* Countdown Bar + Page Dots */}
          <div className="flex items-center gap-3">
            <div
              className="h-2.5 w-24 overflow-hidden rounded-full bg-slate-200 dark:bg-[#232B3A]"
              aria-hidden="true"
            >
              <div
                className="h-full rounded-full bg-[#FF6B00] transition-all duration-300"
                style={{ width: `${isPlaying ? Math.max(elapsedRatio, 6) : 12}%` }}
              />
            </div>

            <div className="flex items-center gap-1.5" role="group" aria-label="Strany tabule">
              {Array.from({ length: totalPages }, (_, idx) => {
                const page = idx + 1;
                const active = page === currentPage;
                return (
                  <button
                    key={page}
                    type="button"
                    onClick={() => onSelectPage(page)}
                    aria-label={`Strana ${page}`}
                    aria-current={active ? 'page' : undefined}
                    className={`h-8 min-w-[32px] rounded-md px-2 font-mono text-xs font-extrabold tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00] ${
                      active
                        ? 'bg-[#FF6B00] text-[#050608]'
                        : 'border border-slate-300 bg-slate-100 text-slate-700 hover:border-[#FF6B00] dark:border-[#2E3747] dark:bg-[#131822] dark:text-[#CBD5E1]'
                    }`}
                  >
                    {page}
                  </button>
                );
              })}
            </div>

            <span className="text-xs font-bold text-slate-600 dark:text-[#9AA6BA] whitespace-nowrap">
              {isPlaying ? 'beží' : 'stojí'}
            </span>
          </div>

          <div aria-hidden="true" className="hidden sm:block h-6 w-[2px] bg-slate-200 dark:bg-[#242C3A]" />

          {/* Page Duration Controls */}
          <div className="flex items-center gap-2 whitespace-nowrap">
            <span className="hidden md:inline text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-[#9AA6BA]">
              Čas strany
            </span>
            <button
              type="button"
              onClick={() => onAdjustDuration(-10)}
              className="h-10 rounded-lg border border-slate-300 bg-slate-100 px-3 font-mono text-xs font-bold text-slate-900 transition-colors hover:border-[#FF6B00] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00] dark:border-[#2E3747] dark:bg-[#131822] dark:text-[#E2E8F0] whitespace-nowrap shrink-0"
            >
              -10 s
            </button>
            <span className="min-w-[54px] text-center font-mono text-sm font-extrabold tabular-nums text-slate-950 dark:text-white">
              {pageDuration} s
            </span>
            <button
              type="button"
              onClick={() => onAdjustDuration(10)}
              className="h-10 rounded-lg border border-slate-300 bg-slate-100 px-3 font-mono text-xs font-bold text-slate-900 transition-colors hover:border-[#FF6B00] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00] dark:border-[#2E3747] dark:bg-[#131822] dark:text-[#E2E8F0] whitespace-nowrap shrink-0"
            >
              +10 s
            </button>
          </div>

          <div aria-hidden="true" className="hidden sm:block h-6 w-[2px] bg-slate-200 dark:bg-[#242C3A]" />

          {/* Projector Density Switcher: 2 / 4 / 6 tables per wall */}
          <div
            className="flex items-center gap-1 rounded-lg border border-slate-300 bg-slate-100 p-1 dark:border-[#2E3747] dark:bg-[#131822]"
            role="group"
            aria-label="Počet stolov na obrazovke"
          >
            {([2, 4, 6] as TablesPerPage[]).map((count) => {
              const active = density === count;
              return (
                <button
                  key={count}
                  type="button"
                  onClick={() => onChangeDensity(count)}
                  className={`h-8 rounded-md px-2.5 text-xs font-extrabold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00] ${
                    active
                      ? 'bg-[#FF6B00] text-[#050608]'
                      : 'text-slate-700 hover:text-slate-950 dark:text-[#CBD5E1] dark:hover:text-white'
                  }`}
                >
                  {count} {count === 6 ? 'stolov' : 'stoly'}
                </button>
              );
            })}
          </div>

          {/* Wall Contrast Mode Toggle (Dark CHOPPA vs Bright-Wall High Contrast) */}
          <button
            type="button"
            onClick={onToggleTheme}
            title="Prepnúť tmavý režim CHOPPA alebo svetlú stenu pre slabý projektor"
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-300 bg-slate-100 px-3 text-xs font-extrabold text-slate-900 transition-colors hover:border-[#FF6B00] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00] dark:border-[#2E3747] dark:bg-[#131822] dark:text-[#E2E8F0] whitespace-nowrap shrink-0"
          >
            {wallTheme === 'dark' ? (
              <>
                <Sun className="h-4 w-4 text-[#FF851B]" />
                <span>Svetlá stena</span>
              </>
            ) : (
              <>
                <Moon className="h-4 w-4 text-slate-800" />
                <span>Tmavý režim</span>
              </>
            )}
          </button>
        </div>

        {/* Right: Pure Wall Mode, Fullscreen & Tournament Control */}
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onHideControls}
            title="Skryť spodnú lištu pre čistú projekciu (kláves H)"
            aria-label="Skryť spodnú lištu"
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-300 bg-slate-100 text-slate-900 transition-colors hover:border-[#FF6B00] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00] dark:border-[#2E3747] dark:bg-[#131822] dark:text-[#E2E8F0]"
          >
            <EyeOff className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={onToggleFullscreen}
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-300 bg-slate-100 px-3.5 text-xs font-extrabold text-slate-900 transition-colors hover:border-[#FF6B00] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00] dark:border-[#2E3747] dark:bg-[#131822] dark:text-[#E2E8F0] whitespace-nowrap shrink-0"
          >
            {isFullscreen ? (
              <Minimize2 className="h-4 w-4" />
            ) : (
              <Maximize2 className="h-4 w-4" />
            )}
            <span>{isFullscreen ? 'Ukončiť celú' : 'Na celú obrazovku'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenTournamentPanel}
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-300 bg-slate-100 px-3.5 text-xs font-extrabold text-slate-900 transition-colors hover:border-[#FF6B00] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00] dark:border-[#2E3747] dark:bg-[#131822] dark:text-[#E2E8F0] whitespace-nowrap shrink-0"
          >
            <SlidersHorizontal className="h-4 w-4" />
            <span>Správa stolov</span>
          </button>
        </div>
      </div>
    </footer>
  );
};
