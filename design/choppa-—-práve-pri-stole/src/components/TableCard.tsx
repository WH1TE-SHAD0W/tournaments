import React from 'react';
import { MatchStatus, TableMatch, TablesPerPage } from '../types/tournament';

interface TableCardProps {
  table: TableMatch;
  density: TablesPerPage;
  onSelect: (tableNumber: number) => void;
}

function formatDuration(totalSec: number): string {
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const TableCard: React.FC<TableCardProps> = ({
  table,
  density,
  onSelect,
}) => {
  const isLive = table.status === MatchStatus.LIVE;
  const isFinished = table.status === MatchStatus.FINISHED;
  const showScore = isLive || isFinished;

  // Typography & geometry engineered so TABLE NUMBER + PLAYER NAMES + SCORE dominate the wall
  const numberBlockClass =
    density === 2
      ? 'w-[128px] xl:w-[164px]'
      : density === 4
        ? 'w-[92px] xl:w-[122px]'
        : 'w-[70px] xl:w-[88px]';

  const numberTextClass =
    density === 2
      ? 'text-[7.25rem] xl:text-[9.75rem]'
      : density === 4
        ? 'text-[5.25rem] xl:text-[6.85rem]'
        : 'text-[3.75rem] xl:text-[4.85rem]';

  const tableWordClass =
    density === 2
      ? 'text-base xl:text-lg'
      : density === 4
        ? 'text-xs xl:text-sm'
        : 'text-[10px] xl:text-xs';

  const playerTextClass =
    density === 2
      ? 'text-[clamp(2.25rem,3.4vw,4rem)] leading-[1.02]'
      : density === 4
        ? 'text-[clamp(1.65rem,2.35vw,2.85rem)] leading-[1.03]'
        : 'text-[clamp(1.2rem,1.6vw,1.95rem)] leading-[1.05]';

  // MASSIVE Sets & Current-Set Points for weak-projector scoreboard legibility
  const setsColWidth =
    density === 2
      ? 'w-[4.75rem] xl:w-[6.25rem]'
      : density === 4
        ? 'w-[3.5rem] xl:w-[4.75rem]'
        : 'w-[2.6rem] xl:w-[3.4rem]';

  const pointsColWidth =
    density === 2
      ? 'w-[6.25rem] xl:w-[8.25rem]'
      : density === 4
        ? 'w-[4.75rem] xl:w-[6.25rem]'
        : 'w-[3.5rem] xl:w-[4.5rem]';

  const setsNumberClass =
    density === 2
      ? 'text-[4.75rem] xl:text-[6.5rem]'
      : density === 4
        ? 'text-[3.5rem] xl:text-[4.85rem]'
        : 'text-[2.45rem] xl:text-[3.35rem]';

  const pointsNumberClass =
    density === 2
      ? 'text-[5.5rem] xl:text-[7.5rem]'
      : density === 4
        ? 'text-[4rem] xl:text-[5.5rem]'
        : 'text-[2.75rem] xl:text-[3.85rem]';

  const serveDotClass =
    density === 2
      ? 'h-4 w-4 xl:h-5 xl:w-5'
      : density === 4
        ? 'h-3 w-3 xl:h-4 xl:w-4'
        : 'h-2.5 w-2.5 xl:h-3 xl:w-3';

  const metaStripClass =
    density === 2
      ? 'text-base xl:text-xl'
      : density === 4
        ? 'text-xs xl:text-base'
        : 'text-[11px] xl:text-sm';

  const queueTextClass =
    density === 2
      ? 'text-lg xl:text-[1.45rem]'
      : density === 4
        ? 'text-sm xl:text-[1.12rem]'
        : 'text-xs xl:text-[0.92rem]';

  const queueIndexClass =
    density === 2
      ? 'text-lg xl:text-2xl w-9'
      : density === 4
        ? 'text-sm xl:text-lg w-7'
        : 'text-xs xl:text-sm w-6';

  const bodyPadding =
    density === 2
      ? 'px-5 py-2.5 xl:px-6 xl:py-3'
      : density === 4
        ? 'px-3.5 py-2 xl:px-4 xl:py-2.5'
        : 'px-2.5 py-1.5 xl:px-3.5 xl:py-2';

  const bottomPadding =
    density === 2
      ? 'px-5 py-2.5 xl:px-6 xl:py-3'
      : density === 4
        ? 'px-3.5 py-1.5 xl:px-4 xl:py-2'
        : 'px-2.5 py-1.5 xl:px-3.5 xl:py-1.5';

  const statusColorClass = isLive
    ? 'text-emerald-700 dark:text-[#34D399]'
    : isFinished
      ? 'text-slate-600 dark:text-[#CBD5E1]'
      : 'text-amber-700 dark:text-[#FFB340]';

  return (
    <button
      type="button"
      onClick={() => onSelect(table.tableNumber)}
      aria-label={`Stôl ${table.tableNumber}: ${table.player1} proti ${table.player2}, stav ${table.sets1}:${table.sets2} (${table.points1}:${table.points2}). Kliknutím upravíte skóre.`}
      className="group relative flex h-full w-full flex-col overflow-hidden rounded-xl border-2 border-slate-300 bg-white text-left transition-colors duration-150 hover:border-[#FF6B00] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#FF6B00] dark:border-[#343E52] dark:bg-[#10141D] dark:hover:border-[#FF7A1A]"
    >
      {/* PRIMARY SCOREBOARD ZONE — Table Number + Names + Giant Score */}
      <div className="flex min-h-0 flex-1 items-stretch">
        {/* Edge-to-Edge Giant Table Number Column */}
        <div
          className={`flex shrink-0 flex-col items-center justify-center bg-[#FF6B00] text-[#050608] select-none ${numberBlockClass}`}
        >
          <span
            className={`font-extrabold uppercase tracking-[0.14em] leading-none opacity-90 ${tableWordClass}`}
          >
            STÔL
          </span>
          <span
            className={`font-display font-extrabold tabular-nums leading-[0.8] tracking-tight mt-0.5 ${numberTextClass}`}
          >
            {table.tableNumber}
          </span>
          {showScore && (
            <span className="mt-2 font-mono text-[10px] xl:text-xs font-extrabold uppercase tracking-wider text-[#050608]/85">
              Z {table.bestOf}
            </span>
          )}
        </div>

        {/* Scoreboard Body */}
        <div className={`flex min-w-0 flex-1 flex-col justify-between ${bodyPadding}`}>
          {/* Compact Top Column Header Line */}
          <div className="flex items-center justify-between gap-2 leading-none">
            <div className={`flex items-center gap-2 font-extrabold whitespace-nowrap truncate ${metaStripClass}`}>
              <span className="text-[#C84300] dark:text-[#FF8A2B]">
                {table.group}
              </span>
              <span aria-hidden="true" className="text-slate-400 dark:text-[#64748B]">
                ·
              </span>
              <span className={`tracking-wide ${statusColorClass}`}>
                {table.status}
              </span>
              {showScore && table.referee && (
                <>
                  <span aria-hidden="true" className="hidden sm:inline text-slate-400 dark:text-[#64748B]">
                    ·
                  </span>
                  <span className="hidden sm:inline font-bold text-slate-500 dark:text-[#9AA6BA]">
                    Rozh. {table.referee}
                  </span>
                </>
              )}
            </div>

            {/* Aligned Score Column Headers */}
            {showScore && (
              <div className="flex shrink-0 items-center gap-2 font-mono text-[11px] xl:text-xs font-extrabold uppercase tracking-wider">
                <span className={`text-center text-slate-500 dark:text-[#9AA6BA] ${setsColWidth}`}>
                  SETY
                </span>
                <span className={`text-center text-[#D94E00] dark:text-[#FF8A2B] ${pointsColWidth}`}>
                  SET {table.currentSet}
                </span>
              </div>
            )}
          </div>

          {/* TWO GIANT PLAYER + SCORE ROWS */}
          <div className="my-1 flex flex-1 flex-col justify-center">
            {/* Player 1 Row */}
            <div className="flex flex-1 items-center justify-between gap-2.5 py-0.5">
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                {isLive && (
                  <span
                    aria-label={table.serving === 1 ? 'Podáva' : undefined}
                    className={`shrink-0 rounded-full ${serveDotClass} ${
                      table.serving === 1
                        ? 'bg-[#FF6B00]'
                        : 'bg-transparent'
                    }`}
                  />
                )}
                <span
                  className={`min-w-0 truncate font-extrabold tracking-[-0.02em] text-slate-950 dark:text-white ${playerTextClass}`}
                >
                  {table.player1}
                </span>
              </div>

              {showScore && (
                <div className="flex shrink-0 items-center gap-2 font-display tabular-nums">
                  <span
                    className={`text-center font-extrabold leading-none text-[#D94E00] dark:text-[#FF851B] ${setsColWidth} ${setsNumberClass}`}
                  >
                    {table.sets1}
                  </span>
                  <div
                    className={`flex items-center justify-center rounded-lg border-2 border-slate-900 bg-slate-950 py-0.5 text-white dark:border-[#3E4A61] dark:bg-[#1B2231] dark:text-white ${pointsColWidth}`}
                  >
                    <span className={`font-extrabold leading-[0.9] ${pointsNumberClass}`}>
                      {table.points1}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Crisp High-Contrast Mid Divider */}
            <div className="my-1 h-[2px] w-full bg-slate-200 dark:bg-[#2A3244]" />

            {/* Player 2 Row */}
            <div className="flex flex-1 items-center justify-between gap-2.5 py-0.5">
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                {isLive && (
                  <span
                    aria-label={table.serving === 2 ? 'Podáva' : undefined}
                    className={`shrink-0 rounded-full ${serveDotClass} ${
                      table.serving === 2
                        ? 'bg-[#FF6B00]'
                        : 'bg-transparent'
                    }`}
                  />
                )}
                <span
                  className={`min-w-0 truncate font-extrabold tracking-[-0.02em] text-slate-950 dark:text-white ${playerTextClass}`}
                >
                  {table.player2}
                </span>
              </div>

              {showScore && (
                <div className="flex shrink-0 items-center gap-2 font-display tabular-nums">
                  <span
                    className={`text-center font-extrabold leading-none text-[#D94E00] dark:text-[#FF851B] ${setsColWidth} ${setsNumberClass}`}
                  >
                    {table.sets2}
                  </span>
                  <div
                    className={`flex items-center justify-center rounded-lg border-2 border-slate-900 bg-slate-950 py-0.5 text-white dark:border-[#3E4A61] dark:bg-[#1B2231] dark:text-white ${pointsColWidth}`}
                  >
                    <span className={`font-extrabold leading-[0.9] ${pointsNumberClass}`}>
                      {table.points2}
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Single-Line Live Match Timing Bar (Only when live/finished) */}
          {showScore && (
            <div
              className={`flex items-center justify-between gap-3 pt-0.5 leading-none text-slate-600 dark:text-[#B4C0D3] ${metaStripClass}`}
            >
              <div className="flex items-center gap-4 whitespace-nowrap">
                <span className="font-bold">
                  Set{' '}
                  <strong className="font-mono font-extrabold tabular-nums text-slate-950 dark:text-white">
                    {formatDuration(table.setDurationSec)}
                  </strong>
                </span>
                <span aria-hidden="true" className="text-slate-400 dark:text-[#4B5568]">
                  ·
                </span>
                <span className="font-bold">
                  Zápas{' '}
                  <strong className="font-mono font-extrabold tabular-nums text-slate-950 dark:text-white">
                    {formatDuration(table.matchDurationSec)}
                  </strong>
                </span>
              </div>
              <span className="hidden sm:inline font-mono text-[11px] xl:text-xs font-extrabold uppercase tracking-wider text-slate-500 dark:text-[#9AA6BA] whitespace-nowrap">
                Najlepší z {table.bestOf}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Compact Secondary Upcoming Queue Band */}
      <div
        className={`shrink-0 border-t-2 border-slate-200 bg-slate-100/95 dark:border-[#242C3C] dark:bg-[#0A0D13] ${bottomPadding}`}
      >
        {table.queue.length === 0 ? (
          <div className={`font-semibold text-slate-500 dark:text-[#8E9BB0] ${queueTextClass}`}>
            Žiadne ďalšie zápasy v rade
          </div>
        ) : (
          <div className="flex flex-col gap-0.5">
            {table.queue.slice(0, 2).map((item, idx) => (
              <div
                key={item.id}
                className={`flex items-center justify-between gap-2 leading-tight ${queueTextClass}`}
              >
                <div className="flex min-w-0 flex-1 items-baseline gap-2">
                  <span
                    className={`shrink-0 font-mono font-extrabold tabular-nums text-[#D94E00] dark:text-[#FF851B] ${queueIndexClass}`}
                  >
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  <div className="min-w-0 truncate">
                    <span className="font-bold text-slate-950 dark:text-white">
                      {item.player1}
                    </span>
                    <span className="mx-1.5 font-semibold text-slate-500 dark:text-[#9AA6BA]">
                      proti
                    </span>
                    <span className="font-bold text-slate-950 dark:text-white">
                      {item.player2}
                    </span>
                  </div>
                </div>
                <span className="shrink-0 font-bold text-slate-600 dark:text-[#B4C0D3] whitespace-nowrap">
                  {item.group}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </button>
  );
};
