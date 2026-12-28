import React from 'react';
import {
  BoardView,
  PlayoffSlideDescriptor,
  TournamentMeta,
} from '../types/tournament';
import { ChoppaLogo } from './ChoppaLogo';

interface TopProjectorBarProps {
  meta: TournamentMeta;
  activeView: BoardView;
  currentPage: number;
  totalPages: number;
  activePlayoffSlide?: PlayoffSlideDescriptor;
  isPlaying: boolean;
  secondsRemaining: number;
}

export const TopProjectorBar: React.FC<TopProjectorBarProps> = ({
  meta,
  activeView,
  currentPage,
  totalPages,
  activePlayoffSlide,
  isPlaying,
  secondsRemaining,
}) => {
  const progressPercent =
    meta.totalMatches > 0
      ? Math.round((meta.completedMatches / meta.totalMatches) * 100)
      : 0;

  const displayTitle =
    activeView === 'playoff' ? 'Pavúk play-off' : meta.title;

  return (
    <header className="w-full shrink-0 border-b-2 border-slate-300 bg-white px-3 py-1.5 xl:px-5 dark:border-[#242B38] dark:bg-[#090C11]">
      <div className="flex items-center justify-between gap-3 overflow-hidden">
        {/* Left Zone: Brand + Active Slide Title inline */}
        <div className="flex min-w-0 items-center gap-3">
          <ChoppaLogo size="sm" />
          <div
            aria-hidden="true"
            className="hidden sm:block h-6 w-[2px] shrink-0 bg-slate-300 dark:bg-[#2A3242]"
          />
          <div className="flex min-w-0 items-baseline gap-2.5">
            <h1 className="truncate font-display text-2xl sm:text-3xl xl:text-4xl font-extrabold uppercase tracking-wide leading-none text-slate-950 dark:text-white whitespace-nowrap">
              {displayTitle}
            </h1>
            <span className="hidden 2xl:inline text-sm font-bold tracking-wide text-slate-600 dark:text-[#B4C0D3] whitespace-nowrap">
              {meta.dateLabel} · {meta.eventCode} · {meta.venue}
            </span>
          </div>
        </div>

        {/* Center Zone: Giant 10m-Readable Tournament KPIs */}
        <div className="hidden md:flex shrink-0 items-center gap-5 xl:gap-8">
          <div className="flex items-baseline gap-2 whitespace-nowrap">
            <span className="font-display text-base xl:text-2xl font-extrabold uppercase text-slate-600 dark:text-[#CBD5E1]">
              Prítomní
            </span>
            <span className="font-display text-3xl xl:text-5xl font-extrabold leading-none tabular-nums text-slate-950 dark:text-white">
              {meta.presentCount}
            </span>
          </div>

          <div className="flex items-baseline gap-2 whitespace-nowrap">
            <span className="font-display text-base xl:text-2xl font-extrabold uppercase text-slate-600 dark:text-[#CBD5E1]">
              Hrajú
            </span>
            <span className="font-display text-3xl xl:text-5xl font-extrabold leading-none tabular-nums text-slate-950 dark:text-white">
              {meta.playingCount}
            </span>
          </div>

          {/* Inline Match Completion Bar */}
          <div className="hidden lg:flex items-center gap-3">
            <span className="font-display text-3xl xl:text-5xl font-extrabold leading-none tabular-nums text-slate-950 dark:text-white">
              {progressPercent}%
            </span>
            <div className="flex flex-col gap-1 min-w-[165px] xl:min-w-[210px]">
              <span className="font-display text-lg xl:text-2xl font-extrabold leading-none tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                {meta.completedMatches} / {meta.totalMatches}{' '}
                <span className="text-sm xl:text-lg uppercase text-slate-600 dark:text-[#CBD5E1]">
                  zápasov
                </span>
              </span>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-[#2E384D]">
                <div
                  className="h-full rounded-full bg-[#FF7A00] transition-all duration-300"
                  style={{
                    width: `${Math.max(progressPercent, meta.completedMatches > 0 ? 4 : 0)}%`,
                  }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Right Zone: Page/Stage Counter & Live/Paused Readout */}
        <div className="flex shrink-0 items-center gap-3">
          {activeView === 'tables' ? (
            <div className="flex items-baseline gap-2 whitespace-nowrap">
              <span className="hidden sm:inline font-display text-lg xl:text-2xl font-extrabold uppercase tracking-wide text-slate-600 dark:text-[#CBD5E1]">
                Strana
              </span>
              <span className="font-display text-3xl xl:text-5xl font-extrabold leading-none tabular-nums text-[#D94E00] dark:text-[#FF922B]">
                {currentPage} / {totalPages}
              </span>
            </div>
          ) : (
            <span className="font-display text-3xl xl:text-5xl font-extrabold uppercase tracking-wide leading-none text-[#D94E00] dark:text-[#FF922B] whitespace-nowrap">
              {activePlayoffSlide?.label ?? 'PLAY-OFF'}
            </span>
          )}

          {isPlaying ? (
            <div className="flex items-center gap-1.5 rounded-md border-2 border-[#FF6B00] bg-[#FF6B00]/15 px-2.5 py-1 whitespace-nowrap">
              <span
                className="h-2 w-2 rounded-full bg-[#FF6B00]"
                aria-hidden="true"
              />
              <span className="text-xs font-extrabold uppercase tracking-wider text-[#C84300] dark:text-[#FF943D]">
                NAŽIVO
              </span>
              <span className="font-mono text-xs font-extrabold tabular-nums text-slate-900 dark:text-white">
                {secondsRemaining}s
              </span>
            </div>
          ) : (
            <div className="rounded-md bg-slate-950 px-2.5 py-1 text-xs font-extrabold uppercase tracking-wider text-white dark:bg-white dark:text-slate-950 whitespace-nowrap">
              POZASTAVENÉ
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
