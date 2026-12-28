import React from 'react';
import { TournamentMeta } from '../types/tournament';
import { ChoppaLogo } from './ChoppaLogo';

interface TopProjectorBarProps {
  meta: TournamentMeta;
  currentPage: number;
  totalPages: number;
  isPlaying: boolean;
  secondsRemaining: number;
}

export const TopProjectorBar: React.FC<TopProjectorBarProps> = ({
  meta,
  currentPage,
  totalPages,
  isPlaying,
  secondsRemaining,
}) => {
  const progressPercent =
    meta.totalMatches > 0
      ? Math.round((meta.completedMatches / meta.totalMatches) * 100)
      : 0;

  return (
    <header className="w-full shrink-0 border-b-2 border-slate-300 bg-white px-3.5 py-2 xl:px-5 xl:py-2 dark:border-[#242B38] dark:bg-[#090C11]">
      <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
        {/* Left Zone: Brand + Primary Wall Title inline */}
        <div className="flex items-center gap-3.5 min-w-0">
          <ChoppaLogo size="sm" />
          <div
            aria-hidden="true"
            className="hidden sm:block h-7 w-[2px] bg-slate-300 dark:bg-[#2A3242]"
          />
          <div className="flex items-baseline gap-3 min-w-0">
            <h1 className="text-xl sm:text-2xl xl:text-3xl font-extrabold tracking-tight leading-none text-slate-950 dark:text-white whitespace-nowrap">
              {meta.title}
            </h1>
            <span className="hidden xl:inline text-xs font-bold tracking-wide text-slate-600 dark:text-[#A9B4C7] whitespace-nowrap">
              {meta.dateLabel} · {meta.eventCode} · {meta.venue}
            </span>
          </div>
        </div>

        {/* Center Zone: Big Compact Tournament KPIs */}
        <div className="flex items-center gap-5 xl:gap-8">
          <div className="flex items-baseline gap-2 whitespace-nowrap">
            <span className="text-xs xl:text-sm font-bold text-slate-600 dark:text-[#B4C0D3]">
              Prítomní
            </span>
            <span className="font-display text-3xl xl:text-4xl font-extrabold leading-none tabular-nums text-slate-950 dark:text-white">
              {meta.presentCount}
            </span>
          </div>

          <div className="flex items-baseline gap-2 whitespace-nowrap">
            <span className="text-xs xl:text-sm font-bold text-slate-600 dark:text-[#B4C0D3]">
              Hrajú
            </span>
            <span className="font-display text-3xl xl:text-4xl font-extrabold leading-none tabular-nums text-slate-950 dark:text-white">
              {meta.playingCount}
            </span>
          </div>

          {/* Inline Match Completion Bar */}
          <div className="hidden lg:flex items-center gap-3">
            <span className="font-display text-3xl xl:text-4xl font-extrabold leading-none tabular-nums text-slate-950 dark:text-white">
              {progressPercent}%
            </span>
            <div className="flex flex-col gap-1 min-w-[165px] xl:min-w-[200px]">
              <span className="font-mono text-sm xl:text-base font-extrabold leading-none tabular-nums text-slate-800 dark:text-[#E2E8F0]">
                {meta.completedMatches} / {meta.totalMatches}{' '}
                <span className="font-sans text-xs font-bold text-slate-600 dark:text-[#A9B4C7]">
                  zápasov
                </span>
              </span>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-[#222936]">
                <div
                  className="h-full rounded-full bg-[#FF6B00] transition-transform duration-300 origin-left"
                  style={{
                    width: `${Math.max(progressPercent, meta.completedMatches > 0 ? 4 : 0)}%`,
                  }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Right Zone: Giant Page Indicator & Live/Paused Readout */}
        <div className="flex items-center gap-3.5 shrink-0">
          <div className="flex items-baseline gap-1.5 whitespace-nowrap">
            <span className="text-xs font-extrabold uppercase tracking-[0.12em] text-slate-600 dark:text-[#B4C0D3]">
              Strana
            </span>
            <span className="font-display text-3xl xl:text-4xl font-extrabold leading-none tabular-nums text-[#D94E00] dark:text-[#FF851B]">
              {currentPage} / {totalPages}
            </span>
          </div>

          {isPlaying ? (
            <div className="flex items-center gap-2 rounded-md border-2 border-[#FF6B00] bg-[#FF6B00]/15 px-3 py-1 whitespace-nowrap">
              <span
                className="h-2.5 w-2.5 rounded-full bg-[#FF6B00]"
                aria-hidden="true"
              />
              <span className="text-xs xl:text-sm font-extrabold uppercase tracking-wider text-[#C84300] dark:text-[#FF943D]">
                NAŽIVO
              </span>
              <span className="font-mono text-xs xl:text-sm font-extrabold tabular-nums text-slate-900 dark:text-white">
                {secondsRemaining}s
              </span>
            </div>
          ) : (
            <div className="rounded-md bg-slate-950 px-3 py-1.5 text-xs xl:text-sm font-extrabold uppercase tracking-wider text-white dark:bg-white dark:text-slate-950 whitespace-nowrap">
              POZASTAVENÉ
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
