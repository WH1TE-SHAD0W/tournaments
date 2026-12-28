import React from 'react';
import {
  EyeOff,
  FastForward,
  Maximize2,
  Minimize2,
  Moon,
  Pause,
  Play,
  SlidersHorizontal,
  Sun,
} from 'lucide-react';
import {
  BoardView,
  BracketSize,
  TablesPerPage,
  TournamentMeta,
  WallTheme,
} from '../types/tournament';

interface SlideButtonItem {
  shortLabel: string;
  title: string;
}

interface BottomControlBarProps {
  meta: TournamentMeta;
  activeView: BoardView;
  onChangeView: (view: BoardView) => void;
  isPlaying: boolean;
  onTogglePlay: () => void;
  activeSlideIndex: number;
  slideItems: SlideButtonItem[];
  onSelectSlide: (slideIndex: number) => void;
  pageDuration: number;
  secondsRemaining: number;
  onAdjustDuration: (delta: number) => void;
  density: TablesPerPage;
  onChangeDensity: (density: TablesPerPage) => void;
  bracketSize: BracketSize;
  onChangeBracketSize: (size: BracketSize) => void;
  onCompleteActivePlayoffRound: () => void;
  canAdvancePlayoffRound: boolean;
  wallTheme: WallTheme;
  onToggleTheme: () => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  onHideControls: () => void;
  onOpenEditor: () => void;
}

export const BottomControlBar: React.FC<BottomControlBarProps> = ({
  meta,
  activeView,
  onChangeView,
  isPlaying,
  onTogglePlay,
  activeSlideIndex,
  slideItems,
  onSelectSlide,
  pageDuration,
  secondsRemaining,
  onAdjustDuration,
  density,
  onChangeDensity,
  bracketSize,
  onChangeBracketSize,
  onCompleteActivePlayoffRound,
  canAdvancePlayoffRound,
  wallTheme,
  onToggleTheme,
  isFullscreen,
  onToggleFullscreen,
  onHideControls,
  onOpenEditor,
}) => {
  const elapsedRatio =
    pageDuration > 0
      ? Math.min(
          100,
          Math.max(0, ((pageDuration - secondsRemaining) / pageDuration) * 100)
        )
      : 0;

  return (
    <footer className="w-full shrink-0 border-t-2 border-slate-300 bg-white px-3 py-1.5 xl:px-5 dark:border-[#242B38] dark:bg-[#090C11]">
      <div className="flex items-center justify-between gap-2 overflow-x-auto">
        {/* Left: Quiet Brand + Screen Switcher */}
        <div className="flex items-center gap-3 shrink-0">
          <div className="hidden 2xl:flex items-center gap-2 text-xs font-extrabold tracking-wider uppercase text-slate-600 dark:text-[#9AA6BA] whitespace-nowrap">
            <span className="text-slate-950 dark:text-white">
              CHOPPA<span className="text-[#FF6B00]">.</span>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {meta.eventCode} · {meta.yearCode}
            </span>
          </div>

          <div
            className="flex items-center gap-1 rounded-lg border border-slate-300 bg-slate-100 p-1 dark:border-[#2E3747] dark:bg-[#131822]"
            role="group"
            aria-label="Obrazovka projektora"
          >
            <button
              type="button"
              onClick={() => onChangeView('tables')}
              className={`h-8 rounded-md px-2.5 text-xs font-extrabold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00] ${
                activeView === 'tables'
                  ? 'bg-[#FF6B00] text-[#050608]'
                  : 'text-slate-700 hover:text-slate-950 dark:text-[#CBD5E1] dark:hover:text-white'
              }`}
            >
              Práve pri stole
            </button>
            <button
              type="button"
              onClick={() => onChangeView('playoff')}
              className={`h-8 rounded-md px-2.5 text-xs font-extrabold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00] ${
                activeView === 'playoff'
                  ? 'bg-[#FF6B00] text-[#050608]'
                  : 'text-slate-700 hover:text-slate-950 dark:text-[#CBD5E1] dark:hover:text-white'
              }`}
            >
              Pavúk play-off
            </button>
          </div>
        </div>

        {/* Center: Playback, Unified Slides, Timing & View-Specific Projector Controls */}
        <div className="flex shrink-0 items-center gap-1.5 xl:gap-2.5">
          {/* Play / Pause */}
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={
              isPlaying ? 'Pozastaviť prepínanie strán' : 'Spustiť prepínanie strán'
            }
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border-2 border-slate-300 bg-slate-100 text-slate-950 transition-colors hover:border-[#FF6B00] hover:text-[#D94E00] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00] dark:border-[#2E3747] dark:bg-[#131822] dark:text-white dark:hover:border-[#FF7A1A]"
          >
            {isPlaying ? (
              <Pause className="h-4 w-4" />
            ) : (
              <Play className="h-4 w-4 ml-0.5" />
            )}
          </button>

          {/* Unified Slideshow Dots/Buttons + Progress Bar */}
          <div className="flex items-center gap-2">
            <div
              className="flex items-center gap-1"
              role="group"
              aria-label="Snímky prezentácie"
            >
              {slideItems.map((item, idx) => {
                const active = idx === activeSlideIndex;
                return (
                  <button
                    key={`${item.shortLabel}-${idx}`}
                    type="button"
                    onClick={() => onSelectSlide(idx)}
                    title={item.title}
                    aria-label={item.title}
                    aria-current={active ? 'page' : undefined}
                    className={`h-8 min-w-[28px] rounded-md px-1.5 font-mono text-xs font-extrabold tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00] ${
                      active
                        ? 'bg-[#FF6B00] text-[#050608]'
                        : 'border border-slate-300 bg-slate-100 text-slate-700 hover:border-[#FF6B00] dark:border-[#2E3747] dark:bg-[#131822] dark:text-[#CBD5E1]'
                    }`}
                  >
                    {item.shortLabel}
                  </button>
                );
              })}
            </div>

            <div
              className="hidden xl:block h-2 w-16 overflow-hidden rounded-full bg-slate-200 dark:bg-[#232B3A]"
              aria-hidden="true"
            >
              <div
                className="h-full rounded-full bg-[#FF6B00] transition-all duration-300"
                style={{
                  width: `${isPlaying ? Math.max(elapsedRatio, 8) : 12}%`,
                }}
              />
            </div>
          </div>

          {/* Page Duration Controls */}
          <div className="flex items-center gap-1 whitespace-nowrap">
            <button
              type="button"
              onClick={() => onAdjustDuration(-10)}
              className="h-9 rounded-lg border border-slate-300 bg-slate-100 px-2 font-mono text-xs font-bold text-slate-900 transition-colors hover:border-[#FF6B00] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00] dark:border-[#2E3747] dark:bg-[#131822] dark:text-[#E2E8F0] whitespace-nowrap shrink-0"
            >
              -10s
            </button>
            <span className="min-w-[40px] text-center font-mono text-xs font-extrabold tabular-nums text-slate-950 dark:text-white">
              {pageDuration}s
            </span>
            <button
              type="button"
              onClick={() => onAdjustDuration(10)}
              className="h-9 rounded-lg border border-slate-300 bg-slate-100 px-2 font-mono text-xs font-bold text-slate-900 transition-colors hover:border-[#FF6B00] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00] dark:border-[#2E3747] dark:bg-[#131822] dark:text-[#E2E8F0] whitespace-nowrap shrink-0"
            >
              +10s
            </button>
          </div>

          {/* View-Specific Control: Tables Density OR Play-off Size (4/8/16/32) + Advance Round */}
          {activeView === 'tables' ? (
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
                    className={`h-7 rounded-md px-2 text-xs font-extrabold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00] ${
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
          ) : (
            <div className="flex items-center gap-2">
              <div
                className="flex items-center gap-1 rounded-lg border border-slate-300 bg-slate-100 p-1 dark:border-[#2E3747] dark:bg-[#131822]"
                role="group"
                aria-label="Veľkosť play-off pavúka"
              >
                {([4, 8, 16, 32] as BracketSize[]).map((size) => {
                  const active = bracketSize === size;
                  return (
                    <button
                      key={size}
                      type="button"
                      onClick={() => onChangeBracketSize(size)}
                      className={`h-7 rounded-md px-2 font-mono text-xs font-extrabold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00] ${
                        active
                          ? 'bg-[#FF6B00] text-[#050608]'
                          : 'text-slate-700 hover:text-slate-950 dark:text-[#CBD5E1] dark:hover:text-white'
                      }`}
                    >
                      {size}
                    </button>
                  );
                })}
              </div>

              {canAdvancePlayoffRound && (
                <button
                  type="button"
                  onClick={onCompleteActivePlayoffRound}
                  title="Dokončiť aktuálne kolo a posunúť pavúk na ďalšie kolo"
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#FF6B00] bg-[#FF6B00]/15 px-2.5 text-xs font-extrabold text-[#C84300] transition-colors hover:bg-[#FF6B00]/25 dark:text-[#FF943D] whitespace-nowrap shrink-0"
                >
                  <FastForward className="h-3.5 w-3.5" />
                  <span className="hidden lg:inline">Ďalšie kolo</span>
                </button>
              )}
            </div>
          )}

          {/* Wall Contrast Mode Toggle */}
          <button
            type="button"
            onClick={onToggleTheme}
            title="Prepnúť tmavý režim CHOPPA alebo svetlú stenu"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-100 px-2.5 text-xs font-extrabold text-slate-900 transition-colors hover:border-[#FF6B00] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00] dark:border-[#2E3747] dark:bg-[#131822] dark:text-[#E2E8F0] whitespace-nowrap shrink-0"
          >
            {wallTheme === 'dark' ? (
              <>
                <Sun className="h-4 w-4 text-[#FF851B]" />
                <span className="hidden xl:inline">Svetlá stena</span>
              </>
            ) : (
              <>
                <Moon className="h-4 w-4 text-slate-800" />
                <span className="hidden xl:inline">Tmavý režim</span>
              </>
            )}
          </button>
        </div>

        {/* Right: Hide Bar, Fullscreen & Editor */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onHideControls}
            title="Skryť spodnú lištu (kláves H)"
            aria-label="Skryť spodnú lištu"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-300 bg-slate-100 text-slate-900 transition-colors hover:border-[#FF6B00] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00] dark:border-[#2E3747] dark:bg-[#131822] dark:text-[#E2E8F0]"
          >
            <EyeOff className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={onToggleFullscreen}
            title="Celá obrazovka (kláves F)"
            aria-label={isFullscreen ? 'Ukončiť celú obrazovku' : 'Na celú obrazovku'}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-100 px-2.5 text-xs font-extrabold text-slate-900 transition-colors hover:border-[#FF6B00] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00] dark:border-[#2E3747] dark:bg-[#131822] dark:text-[#E2E8F0] whitespace-nowrap shrink-0"
          >
            {isFullscreen ? (
              <Minimize2 className="h-4 w-4" />
            ) : (
              <Maximize2 className="h-4 w-4" />
            )}
            <span className="hidden 2xl:inline">
              {isFullscreen ? 'Ukončiť' : 'Celá obrazovka'}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenEditor}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-100 px-2.5 text-xs font-extrabold text-slate-900 transition-colors hover:border-[#FF6B00] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00] dark:border-[#2E3747] dark:bg-[#131822] dark:text-[#E2E8F0] whitespace-nowrap shrink-0"
          >
            <SlidersHorizontal className="h-4 w-4" />
            <span>{activeView === 'playoff' ? 'Upraviť' : 'Stoly'}</span>
          </button>
        </div>
      </div>
    </footer>
  );
};
