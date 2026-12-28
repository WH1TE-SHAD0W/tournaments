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

  // Calibrated for 1920x1080 Full HD projected on a wall at 10 meters viewing distance
  const numberBlockClass =
    density === 2
      ? 'w-[128px] xl:w-[190px]'
      : density === 4
        ? 'w-[96px] xl:w-[144px]'
        : 'w-[74px] xl:w-[104px]';

  const numberTextClass =
    density === 2
      ? 'text-[clamp(6rem,min(10.8vw,20vh),13.5rem)]'
      : density === 4
        ? 'text-[clamp(4.6rem,min(8vw,15vh),10.25rem)]'
        : 'text-[clamp(3.25rem,min(5.5vw,10.5vh),7rem)]';

  const tableWordClass =
    density === 2
      ? 'text-xl xl:text-2xl'
      : density === 4
        ? 'text-base xl:text-xl'
        : 'text-xs xl:text-base';

  const playerTextClass =
    density === 2
      ? 'text-[clamp(3.25rem,min(5.6vw,10.8vh),7.25rem)] leading-[0.92]'
      : density === 4
        ? 'text-[clamp(2.45rem,min(4.2vw,8vh),5.6rem)] leading-[0.92]'
        : 'text-[clamp(1.75rem,min(2.85vw,5.4vh),3.75rem)] leading-[0.94]';

  const setsColWidth =
    density === 2
      ? 'w-[clamp(4.6rem,7vw,9rem)]'
      : density === 4
        ? 'w-[clamp(3.6rem,5.4vw,7rem)]'
        : 'w-[clamp(2.75rem,3.9vw,5rem)]';

  const pointsColWidth =
    density === 2
      ? 'w-[clamp(6.25rem,9.2vw,11.75rem)]'
      : density === 4
        ? 'w-[clamp(4.8rem,7.2vw,9rem)]'
        : 'w-[clamp(3.75rem,5.3vw,6.6rem)]';

  const setsNumberClass =
    density === 2
      ? 'text-[clamp(5rem,min(8.4vw,15.5vh),10.5rem)] leading-[0.82]'
      : density === 4
        ? 'text-[clamp(3.75rem,min(6.2vw,11.4vh),7.85rem)] leading-[0.82]'
        : 'text-[clamp(2.75rem,min(4.3vw,7.8vh),5.4rem)] leading-[0.82]';

  const pointsNumberClass =
    density === 2
      ? 'text-[clamp(5.5rem,min(9.2vw,17vh),11.5rem)] leading-[0.82]'
      : density === 4
        ? 'text-[clamp(4.2rem,min(7vw,12.8vh),8.85rem)] leading-[0.82]'
        : 'text-[clamp(3rem,min(4.8vw,8.8vh),6rem)] leading-[0.82]';

  const serveDotClass =
    density === 2
      ? 'h-5 w-5 xl:h-7 xl:w-7'
      : density === 4
        ? 'h-4 w-4 xl:h-5 xl:w-5'
        : 'h-3 w-3 xl:h-4 xl:w-4';

  const metaStripClass =
    density === 2
      ? 'text-xl xl:text-3xl'
      : density === 4
        ? 'text-lg xl:text-2xl'
        : 'text-sm xl:text-xl';

  const queueTextClass =
    density === 2
      ? 'text-[clamp(1.6rem,min(2.6vw,4.5vh),3rem)] leading-[1.02]'
      : density === 4
        ? 'text-[clamp(1.3rem,min(2vw,3.5vh),2.35rem)] leading-[1.04]'
        : 'text-[clamp(1.05rem,min(1.45vw,2.5vh),1.7rem)] leading-[1.06]';

  const queueIndexClass =
    density === 2
      ? 'w-10 xl:w-12'
      : density === 4
        ? 'w-8 xl:w-10'
        : 'w-6 xl:w-8';

  const bodyPadding =
    density === 2
      ? 'px-4 py-2 xl:px-6 xl:py-2.5'
      : density === 4
        ? 'px-3 py-1.5 xl:px-4 xl:py-2'
        : 'px-2.5 py-1 xl:px-3.5 xl:py-1.5';

  const bottomPadding =
    density === 2
      ? 'px-4 py-1.5 xl:px-6 xl:py-2'
      : density === 4
        ? 'px-3 py-1 xl:px-4 xl:py-1.5'
        : 'px-2.5 py-1 xl:px-3.5 xl:py-1';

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
      className="group relative flex h-full w-full min-h-0 flex-col overflow-hidden rounded-xl border-[3px] border-slate-500 bg-white text-left transition-colors duration-150 hover:border-[#FF7A00] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#FF7A00] dark:border-[#5A6B88] dark:bg-[#111620] dark:hover:border-[#FF851B]"
    >
      {/* PRIMARY SCOREBOARD ZONE — Giant Table Number + Giant Names + Giant Score */}
      <div className="flex min-h-0 flex-1 items-stretch">
        <div
          className={`flex shrink-0 flex-col items-center justify-center bg-[#FF7A00] text-[#050608] select-none ${numberBlockClass}`}
        >
          <span
            className={`font-display font-extrabold uppercase tracking-[0.12em] leading-none ${tableWordClass}`}
          >
            STÔL
          </span>
          <span
            className={`font-display font-extrabold tabular-nums leading-[0.75] tracking-tight ${numberTextClass}`}
          >
            {table.tableNumber}
          </span>
          {showScore && (
            <span className="mt-1 rounded bg-[#050608] px-2 py-0.5 font-mono text-xs xl:text-sm font-extrabold uppercase tracking-wider text-white">
              Z {table.bestOf}
            </span>
          )}
        </div>

        {/* Scoreboard Body */}
        <div className={`flex min-w-0 min-h-0 flex-1 flex-col justify-between ${bodyPadding}`}>
          {/* Top Status + Aligned Score Headers */}
          <div className="flex shrink-0 items-center justify-between gap-2 leading-none">
            <div className={`flex items-center gap-2 font-display font-extrabold uppercase tracking-wide whitespace-nowrap truncate ${metaStripClass}`}>
              <span className="text-[#C84300] dark:text-[#FF922B]">
                {table.group}
              </span>
              <span aria-hidden="true" className="text-slate-400 dark:text-[#64748B]">
                ·
              </span>
              <span className={statusColorClass}>{table.status}</span>
              {showScore && (
                <>
                  <span aria-hidden="true" className="hidden sm:inline text-slate-400 dark:text-[#64748B]">
                    ·
                  </span>
                  <span className="hidden sm:inline font-mono text-sm xl:text-xl font-extrabold tabular-nums text-slate-800 dark:text-[#E2E8F0]">
                    {formatDuration(table.setDurationSec)}
                  </span>
                </>
              )}
            </div>

            {showScore && (
              <div className="flex shrink-0 items-center gap-2 font-display text-lg xl:text-2xl font-extrabold uppercase tracking-wider">
                <span className={`text-center text-slate-600 dark:text-[#CBD5E1] ${setsColWidth}`}>
                  SETY
                </span>
                <span className={`text-center text-[#D94E00] dark:text-[#FF922B] ${pointsColWidth}`}>
                  SET {table.currentSet}
                </span>
              </div>
            )}
          </div>

          {/* TWO GIANT PLAYER + SCORE ROWS */}
          <div className="mt-0.5 flex min-h-0 flex-1 flex-col">
            {/* Player 1 */}
            <div className="flex min-h-0 flex-1 items-center justify-between gap-2.5 overflow-hidden">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                {isLive && (
                  <span
                    aria-label={table.serving === 1 ? 'Podáva' : undefined}
                    className={`shrink-0 rounded-full ${serveDotClass} ${
                      table.serving === 1 ? 'bg-[#FF7A00]' : 'bg-transparent'
                    }`}
                  />
                )}
                <span
                  className={`min-w-0 truncate font-display font-extrabold tracking-[0.01em] text-slate-950 dark:text-white ${playerTextClass}`}
                >
                  {table.player1}
                </span>
              </div>

              {showScore && (
                <div className="flex shrink-0 items-center gap-2 font-display tabular-nums">
                  <span
                    className={`text-center font-extrabold text-[#D94E00] dark:text-[#FF922B] ${setsColWidth} ${setsNumberClass}`}
                  >
                    {table.sets1}
                  </span>
                  <div
                    className={`flex items-center justify-center rounded-lg border-2 border-slate-900 bg-slate-950 py-0.5 text-white dark:border-[#7083A6] dark:bg-[#1E283B] dark:text-white ${pointsColWidth}`}
                  >
                    <span className={`font-extrabold ${pointsNumberClass}`}>
                      {table.points1}
                    </span>
                  </div>
                </div>
              )}
            </div>

            <div className="my-0.5 h-[2px] w-full shrink-0 bg-slate-300 dark:bg-[#43526E]" />

            {/* Player 2 */}
            <div className="flex min-h-0 flex-1 items-center justify-between gap-2.5 overflow-hidden">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                {isLive && (
                  <span
                    aria-label={table.serving === 2 ? 'Podáva' : undefined}
                    className={`shrink-0 rounded-full ${serveDotClass} ${
                      table.serving === 2 ? 'bg-[#FF7A00]' : 'bg-transparent'
                    }`}
                  />
                )}
                <span
                  className={`min-w-0 truncate font-display font-extrabold tracking-[0.01em] text-slate-950 dark:text-white ${playerTextClass}`}
                >
                  {table.player2}
                </span>
              </div>

              {showScore && (
                <div className="flex shrink-0 items-center gap-2 font-display tabular-nums">
                  <span
                    className={`text-center font-extrabold text-[#D94E00] dark:text-[#FF922B] ${setsColWidth} ${setsNumberClass}`}
                  >
                    {table.sets2}
                  </span>
                  <div
                    className={`flex items-center justify-center rounded-lg border-2 border-slate-900 bg-slate-950 py-0.5 text-white dark:border-[#7083A6] dark:bg-[#1E283B] dark:text-white ${pointsColWidth}`}
                  >
                    <span className={`font-extrabold ${pointsNumberClass}`}>
                      {table.points2}
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* High-Legibility Upcoming Queue Band */}
      <div
        className={`shrink-0 border-t-2 border-slate-300 bg-slate-100 dark:border-[#364259] dark:bg-[#0A0D14] ${bottomPadding}`}
      >
        {table.queue.length === 0 ? (
          <div className={`font-display font-bold text-slate-500 dark:text-[#A9B7CC] ${queueTextClass}`}>
            Žiadne ďalšie zápasy v rade
          </div>
        ) : (
          <div className="flex flex-col gap-0.5">
            {table.queue.slice(0, 2).map((item, idx) => (
              <div
                key={item.id}
                className={`flex items-center justify-between gap-2 font-display ${queueTextClass}`}
              >
                <div className="flex min-w-0 flex-1 items-baseline gap-2">
                  <span
                    className={`shrink-0 font-mono font-extrabold tabular-nums text-[#D94E00] dark:text-[#FF922B] ${queueIndexClass}`}
                  >
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  <div className="min-w-0 truncate">
                    <span className="font-extrabold text-slate-950 dark:text-white">
                      {item.player1}
                    </span>
                    <span className="mx-1.5 font-bold text-slate-500 dark:text-[#B4C0D3]">
                      vs
                    </span>
                    <span className="font-extrabold text-slate-950 dark:text-white">
                      {item.player2}
                    </span>
                  </div>
                </div>
                <span className="shrink-0 font-extrabold text-slate-700 dark:text-[#E2E8F0] whitespace-nowrap">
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
