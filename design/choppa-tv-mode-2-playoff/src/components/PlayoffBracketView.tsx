import React from 'react';
import {
  BracketMatch,
  KnockoutBracketState,
  MatchStatus,
  PlayoffSlideDescriptor,
} from '../types/tournament';
import { getRoundName } from '../data/initialPlayoff';
import { BracketMinimap } from './BracketMinimap';

interface PlayoffBracketViewProps {
  bracket: KnockoutBracketState;
  standings: {
    first: string | null;
    second: string | null;
    third: string | null;
  };
  activeSlide: PlayoffSlideDescriptor;
  allPlayoffSlides: PlayoffSlideDescriptor[];
  onSelectPlayoffSlice: (sliceIndex: number) => void;
  onSelectMatch: (matchId: string) => void;
}

interface MatchNodeCardProps {
  match: BracketMatch;
  compact: boolean;
  isFinal?: boolean;
  onSelect: () => void;
}

const MatchNodeCard: React.FC<MatchNodeCardProps> = ({
  match,
  compact,
  isFinal = false,
  onSelect,
}) => {
  const isLive = match.status === MatchStatus.LIVE;
  const isFinished = match.status === MatchStatus.FINISHED;
  const hasLivePoints =
    isLive && match.points1 !== null && match.points2 !== null;

  const p1Won =
    isFinished &&
    match.score1 !== null &&
    match.score2 !== null &&
    match.score1 > match.score2;
  const p2Won =
    isFinished &&
    match.score1 !== null &&
    match.score2 !== null &&
    match.score2 > match.score1;

  // Calibrated for 1920x1080 Full HD projected on a wall at 10 meters viewing distance:
  // ~62-72px player names and ~88-140px table/score numerals at 1080p, cleanly clamped for smaller viewports.
  const tableRailClass = compact
    ? 'w-[64px] xl:w-[96px]'
    : 'w-[88px] xl:w-[130px]';

  const tableNumClass = compact
    ? match.tableNumber !== null && match.tableNumber >= 10
      ? 'text-[clamp(2.6rem,min(4.6vw,8vh),6rem)]'
      : 'text-[clamp(3.25rem,min(5.5vw,9.6vh),7.25rem)]'
    : match.tableNumber !== null && match.tableNumber >= 10
      ? 'text-[clamp(4rem,min(6.6vw,11.5vh),8.5rem)]'
      : 'text-[clamp(4.75rem,min(7.8vw,14vh),10rem)]';

  const playerTextClass = compact
    ? 'text-[clamp(1.85rem,min(3.3vw,6.1vh),4.4rem)] leading-[0.94]'
    : 'text-[clamp(2.5rem,min(4.3vw,8.2vh),5.85rem)] leading-[0.94]';

  const setsWidthClass = compact
    ? 'w-[clamp(2.5rem,3.8vw,4.75rem)]'
    : 'w-[clamp(3.6rem,5.4vw,6.8rem)]';

  const setsNumClass = compact
    ? 'text-[clamp(2.6rem,min(4.4vw,7.8vh),5.75rem)] leading-[0.84]'
    : 'text-[clamp(4rem,min(6.6vw,12vh),8.5rem)] leading-[0.82]';

  const pointsWidthClass = compact
    ? 'w-[clamp(3.6rem,5.3vw,6.8rem)]'
    : 'w-[clamp(5.2rem,7.6vw,9.6rem)]';

  const pointsNumClass = compact
    ? 'text-[clamp(2.8rem,min(4.8vw,8.2vh),6.1rem)] leading-[0.84]'
    : 'text-[clamp(4.4rem,min(7.2vw,13vh),9.25rem)] leading-[0.82]';

  const seedClass = compact
    ? 'w-5 xl:w-8 text-[clamp(1.1rem,1.6vw,2rem)]'
    : 'w-7 xl:w-10 text-[clamp(1.4rem,2.1vw,2.5rem)]';

  const borderClass = isFinal
    ? 'border-[#FF7A00] dark:border-[#FF851B]'
    : isLive
      ? 'border-emerald-500 hover:border-[#FF7A00] dark:border-[#22C55E] dark:hover:border-[#FF851B]'
      : 'border-slate-500 hover:border-[#FF7A00] dark:border-[#5A6B88] dark:hover:border-[#FF851B]';

  const renderRow = (
    playerIdx: 1 | 2,
    name: string | null,
    sets: number | null,
    points: number | null,
    seed: number | undefined,
    isWinner: boolean,
    isLoser: boolean
  ) => (
    <div className="flex min-h-0 flex-1 items-center justify-between gap-2 overflow-hidden">
      {/* Left: Serving dot + Seed + 10m-Readable Condensed Player Name */}
      <div className="flex min-w-0 flex-1 items-center gap-1.5 xl:gap-2.5">
        {isLive && (
          <span
            aria-label={match.serving === playerIdx ? 'Podáva' : undefined}
            className={`shrink-0 rounded-full ${
              compact ? 'h-3.5 w-3.5 xl:h-5 xl:w-5' : 'h-4 w-4 xl:h-6 xl:w-6'
            } ${match.serving === playerIdx ? 'bg-[#FF7A00]' : 'bg-transparent'}`}
          />
        )}
        {seed !== undefined && (
          <span
            className={`shrink-0 font-display font-extrabold tabular-nums text-[#D94E00] dark:text-[#FF9838] ${seedClass}`}
          >
            {seed}
          </span>
        )}
        <span
          className={`min-w-0 truncate font-display font-extrabold tracking-[0.01em] ${playerTextClass} ${
            !name
              ? 'text-slate-400 dark:text-[#8E9DB5]'
              : isLoser
                ? 'text-slate-500 dark:text-[#A9B7CC]'
                : 'text-slate-950 dark:text-white'
          }`}
        >
          {name ?? 'Neurčený hráč'}
        </span>
      </div>

      {/* Right: MASSIVE Sets + Current Set Points */}
      <div className="flex shrink-0 items-center gap-1.5 xl:gap-2.5 font-display tabular-nums">
        {hasLivePoints ? (
          <>
            <span
              className={`text-center font-extrabold text-[#D94E00] dark:text-[#FF922B] ${setsWidthClass} ${setsNumClass}`}
            >
              {sets ?? 0}
            </span>
            <div
              className={`flex items-center justify-center rounded-lg border-2 border-slate-900 bg-slate-950 py-0.5 text-white dark:border-[#7083A6] dark:bg-[#1E283B] dark:text-white ${pointsWidthClass}`}
            >
              <span className={`font-extrabold ${pointsNumClass}`}>
                {points}
              </span>
            </div>
          </>
        ) : (
          <div
            className={`flex items-center justify-center rounded-lg border-2 py-0.5 ${pointsWidthClass} ${
              isWinner
                ? 'border-[#FF7A00] bg-[#FF7A00] text-[#050608]'
                : 'border-slate-500 bg-slate-100 text-slate-950 dark:border-[#5D6E8E] dark:bg-[#1B2334] dark:text-white'
            }`}
          >
            <span className={`font-extrabold ${pointsNumClass}`}>
              {sets !== null ? sets : '—'}
            </span>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-label={`${match.roundLabel} #${match.matchIndex + 1}: ${match.player1 ?? 'Neurčený hráč'} proti ${match.player2 ?? 'Neurčený hráč'}`}
      className={`group flex h-full w-full min-h-0 overflow-hidden rounded-xl border-[3px] bg-white text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#FF7A00] dark:bg-[#111620] ${borderClass}`}
    >
      {/* Edge-to-Edge Solid Orange Table Number Rail */}
      {match.tableNumber !== null && (
        <div
          className={`flex shrink-0 flex-col items-center justify-center bg-[#FF7A00] text-[#050608] select-none ${tableRailClass}`}
        >
          <span className="font-display text-sm xl:text-lg font-extrabold uppercase tracking-[0.12em] leading-none">
            STÔL
          </span>
          <span
            className={`font-display font-extrabold tabular-nums leading-[0.76] tracking-tight ${tableNumClass}`}
          >
            {match.tableNumber}
          </span>
          {isLive && (
            <span className="mt-1 rounded bg-[#050608] px-1.5 py-0.5 font-mono text-xs xl:text-sm font-extrabold leading-none text-[#34D399]">
              S{match.currentSet}
            </span>
          )}
        </div>
      )}

      {/* Match Scoreboard Body */}
      <div
        className={`flex min-w-0 min-h-0 flex-1 flex-col justify-between overflow-hidden ${
          compact ? 'px-2.5 py-0.5 xl:px-3.5 xl:py-1' : 'px-3.5 py-1.5 xl:px-5 xl:py-2'
        }`}
      >
        {!compact && (
          <div className="mb-1 flex shrink-0 items-center justify-between gap-2 leading-none">
            <div className="flex min-w-0 items-center gap-2 overflow-hidden">
              <span
                className={`truncate font-display text-lg xl:text-2xl font-extrabold uppercase tracking-[0.06em] ${
                  isFinal
                    ? 'text-[#D94E00] dark:text-[#FF922B]'
                    : 'text-slate-800 dark:text-[#E2E8F0]'
                }`}
              >
                {match.isThirdPlace
                  ? match.roundLabel
                  : `${match.roundLabel}${!isFinal ? ` #${match.matchIndex + 1}` : ''}`}
              </span>
              <span aria-hidden="true" className="text-slate-400 dark:text-[#5B6880]">
                ·
              </span>
              <span
                className={`shrink-0 font-display text-lg xl:text-2xl font-extrabold uppercase tracking-wide ${
                  isLive
                    ? 'text-emerald-700 dark:text-[#34D399]'
                    : isFinished
                      ? 'text-slate-600 dark:text-[#CBD5E1]'
                      : 'text-amber-700 dark:text-[#FFB340]'
                }`}
              >
                {match.player1 || match.player2 ? match.status : 'ČAKÁ SA'}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-2.5 font-display text-lg xl:text-2xl font-extrabold leading-none">
              {hasLivePoints ? (
                <>
                  <span className={`text-center uppercase text-slate-600 dark:text-[#CBD5E1] ${setsWidthClass}`}>
                    SETY
                  </span>
                  <span className={`text-center uppercase text-[#D94E00] dark:text-[#FF922B] ${pointsWidthClass}`}>
                    SET {match.currentSet}
                  </span>
                </>
              ) : isFinished && match.setHistory.length > 0 ? (
                <span className="font-mono text-sm xl:text-lg text-slate-800 dark:text-[#E2E8F0] tabular-nums whitespace-nowrap">
                  {match.setHistory.join('  ')}
                </span>
              ) : (
                <span className={`text-center uppercase text-slate-500 dark:text-[#A9B7CC] ${pointsWidthClass}`}>
                  SETY
                </span>
              )}
            </div>
          </div>
        )}

        {/* Two GIANT Player + Score Rows */}
        <div className="flex min-h-0 flex-1 flex-col">
          {renderRow(
            1,
            match.player1,
            match.score1,
            match.points1,
            match.seed1,
            p1Won,
            p2Won
          )}
          <div className="my-0.5 h-[2px] w-full shrink-0 bg-slate-300 dark:bg-[#43526E]" />
          {renderRow(
            2,
            match.player2,
            match.score2,
            match.points2,
            match.seed2,
            p2Won,
            p1Won
          )}
        </div>

        {/* Crisp Set-by-Set Score Strip on Finished Compact Cards */}
        {compact && isFinished && match.setHistory.length > 0 && (
          <div className="flex shrink-0 items-center justify-between pt-0.5 text-xs xl:text-base font-mono font-extrabold leading-none text-slate-700 dark:text-[#E2E8F0] tabular-nums">
            <span className="font-display text-sm xl:text-base uppercase tracking-wider text-slate-500 dark:text-[#A9B7CC]">
              Konečné
            </span>
            <span>{match.setHistory.join('  ')}</span>
          </div>
        )}
      </div>
    </button>
  );
};

export const PlayoffBracketView: React.FC<PlayoffBracketViewProps> = ({
  bracket,
  standings,
  activeSlide,
  allPlayoffSlides,
  onSelectPlayoffSlice,
  onSelectMatch,
}) => {
  const numRounds = bracket.rounds.length;
  const semiRoundIndex = Math.max(0, numRounds - 2);
  const anchorR = activeSlide.anchorRoundIndex;
  const nextR = Math.min(numRounds - 1, anchorR + 1);
  const isFinalsStage = anchorR === semiRoundIndex;
  const showMinimap = bracket.size > 4;

  const leftMatches = bracket.rounds[anchorR].slice(
    activeSlide.startMatchIndex,
    activeSlide.startMatchIndex + activeSlide.matchCount
  );

  const nextStart = Math.floor(activeSlide.startMatchIndex / 2);
  const nextCount = Math.max(1, Math.ceil(leftMatches.length / 2));
  const centerMatches = bracket.rounds[nextR].slice(
    nextStart,
    nextStart + nextCount
  );

  const leftRoundName = getRoundName(bracket.rounds[anchorR].length);
  const nextRoundName = isFinalsStage
    ? 'Finále & o 3. miesto'
    : getRoundName(bracket.rounds[nextR].length);

  const isFourOnLeft = leftMatches.length > 2;

  const isMatchDone = (m?: BracketMatch) =>
    Boolean(
      m &&
        m.status === MatchStatus.FINISHED &&
        m.score1 !== null &&
        m.score2 !== null &&
        m.score1 !== m.score2
    );

  const podiumRows = [
    {
      rank: '1.',
      label: '1. miesto',
      player: standings.first,
      badgeClass: 'bg-[#FF7A00] text-[#050608]',
      borderClass: 'border-[#FF7A00] dark:border-[#FF851B]',
    },
    {
      rank: '2.',
      label: '2. miesto',
      player: standings.second,
      badgeClass:
        'bg-slate-200 text-slate-950 dark:bg-[#CBD5E1] dark:text-[#050608]',
      borderClass: 'border-slate-500 dark:border-[#5A6B88]',
    },
    {
      rank: '3.',
      label: '3. miesto',
      player: standings.third,
      badgeClass:
        'bg-amber-700 text-white dark:bg-[#C26A27] dark:text-[#050608]',
      borderClass: 'border-slate-500 dark:border-[#5A6B88]',
    },
  ];

  return (
    <div className="flex h-full w-full min-h-0 flex-col gap-2 lg:flex-row lg:gap-0">
      {/* LEFT COLUMN: MAX 4 MASSIVE SCOREBOARD MATCHES */}
      <section
        aria-label={leftRoundName}
        className="flex min-h-0 flex-col gap-1 lg:flex-[1.38]"
      >
        <div className="flex h-7 shrink-0 items-center justify-between px-1 font-display text-xl xl:text-2xl font-extrabold uppercase tracking-[0.06em] leading-none">
          <div className="flex items-center gap-2 truncate">
            <span className="text-[#D94E00] dark:text-[#FF922B]">
              {leftRoundName}
            </span>
            <span aria-hidden="true" className="text-slate-400 dark:text-[#556075]">
              ·
            </span>
            <span className="text-slate-800 dark:text-white whitespace-nowrap">
              #{activeSlide.startMatchIndex + 1}–
              {activeSlide.startMatchIndex + leftMatches.length} /{' '}
              {bracket.rounds[anchorR].length}
            </span>
          </div>
          <div className="hidden sm:flex items-center gap-6 text-lg xl:text-xl font-extrabold pr-3">
            <span className="text-[#D94E00] dark:text-[#FF922B]">SETY</span>
            <span className="text-slate-800 dark:text-white">BODY</span>
          </div>
        </div>

        <div
          className={`grid min-h-0 flex-1 ${
            isFourOnLeft ? 'grid-rows-4 gap-1.5 xl:gap-2' : 'grid-rows-2 gap-3'
          }`}
        >
          {leftMatches.map((match) => (
            <div key={match.id} className="min-h-0">
              <MatchNodeCard
                match={match}
                compact={isFourOnLeft}
                onSelect={() => onSelectMatch(match.id)}
              />
            </div>
          ))}
        </div>
      </section>

      {/* HIGH-CONTRAST SVG BRACKET CONNECTOR BRIDGE */}
      <div
        aria-hidden="true"
        className="hidden lg:flex lg:w-[22px] xl:w-[32px] shrink-0 flex-col pt-8"
      >
        {isFourOnLeft ? (
          <svg
            viewBox="0 0 60 400"
            preserveAspectRatio="none"
            className="h-full w-full"
          >
            <path
              d="M 0 50 H 30 V 100 H 60"
              fill="none"
              stroke={isMatchDone(leftMatches[0]) ? '#FF7A00' : '#64748B'}
              strokeWidth="5.5"
              strokeLinejoin="round"
            />
            <path
              d="M 0 150 H 30 V 100 H 60"
              fill="none"
              stroke={isMatchDone(leftMatches[1]) ? '#FF7A00' : '#64748B'}
              strokeWidth="5.5"
              strokeLinejoin="round"
            />
            <path
              d="M 0 250 H 30 V 300 H 60"
              fill="none"
              stroke={isMatchDone(leftMatches[2]) ? '#FF7A00' : '#64748B'}
              strokeWidth="5.5"
              strokeLinejoin="round"
            />
            <path
              d="M 0 350 H 30 V 300 H 60"
              fill="none"
              stroke={isMatchDone(leftMatches[3]) ? '#FF7A00' : '#64748B'}
              strokeWidth="5.5"
              strokeLinejoin="round"
            />
          </svg>
        ) : (
          <svg
            viewBox="0 0 60 400"
            preserveAspectRatio="none"
            className="h-full w-full"
          >
            <path
              d="M 0 100 H 30 V 100 H 60"
              fill="none"
              stroke={isMatchDone(leftMatches[0]) ? '#FF7A00' : '#64748B'}
              strokeWidth="5.5"
              strokeLinejoin="round"
            />
            <path
              d="M 0 300 H 30 V 100 H 60"
              fill="none"
              stroke={isMatchDone(leftMatches[1]) ? '#FF7A00' : '#64748B'}
              strokeWidth="5.5"
              strokeLinejoin="round"
            />
          </svg>
        )}
      </div>

      {/* CENTER COLUMN: NEXT ROUND (2 GIANT MATCHES, OR FINÁLE + O 3. MIESTO) */}
      <section
        aria-label={nextRoundName}
        className="flex min-h-0 flex-col gap-1 lg:flex-1 lg:pr-2"
      >
        <div className="flex h-7 shrink-0 items-center px-1 font-display text-xl xl:text-2xl font-extrabold uppercase tracking-[0.06em] leading-none text-[#D94E00] dark:text-[#FF922B]">
          {nextRoundName}
        </div>

        <div className="grid min-h-0 flex-1 grid-rows-2 gap-2.5">
          {isFinalsStage ? (
            <>
              <div className="min-h-0">
                {centerMatches[0] && (
                  <MatchNodeCard
                    match={centerMatches[0]}
                    compact={false}
                    isFinal
                    onSelect={() => onSelectMatch(centerMatches[0].id)}
                  />
                )}
              </div>
              <div className="min-h-0">
                <MatchNodeCard
                  match={bracket.thirdPlace}
                  compact={false}
                  onSelect={() => onSelectMatch(bracket.thirdPlace.id)}
                />
              </div>
            </>
          ) : (
            centerMatches.map((match) => (
              <div key={match.id} className="min-h-0">
                <MatchNodeCard
                  match={match}
                  compact={false}
                  onSelect={() => onSelectMatch(match.id)}
                />
              </div>
            ))
          )}
        </div>
      </section>

      {/* RIGHT COLUMN: SLIM BRACKET MINIMAP THUMBNAIL (8/16/32) + PODIUM */}
      <aside
        aria-label={showMinimap ? 'Mapa pavúka' : 'Konečné poradie'}
        className={`flex min-h-0 shrink-0 flex-col gap-2 ${
          showMinimap ? 'lg:w-[152px] xl:w-[190px]' : 'lg:w-[24%]'
        }`}
      >
        {showMinimap && (
          <BracketMinimap
            bracket={bracket}
            activeSlide={activeSlide}
            allPlayoffSlides={allPlayoffSlides}
            onSelectPlayoffSlice={onSelectPlayoffSlice}
            compact={isFinalsStage}
          />
        )}

        {(!showMinimap || isFinalsStage) && (
          <div
            className={`flex min-h-0 flex-col gap-1.5 ${
              showMinimap ? 'shrink-0' : 'flex-1'
            }`}
          >
            <div className="flex h-7 shrink-0 items-center px-1 font-display text-xl xl:text-2xl font-extrabold uppercase tracking-[0.06em] leading-none text-slate-800 dark:text-[#E2E8F0]">
              Poradie
            </div>
            <div
              className={`grid grid-rows-3 ${
                showMinimap ? 'gap-1.5' : 'min-h-0 flex-1 gap-2.5'
              }`}
            >
              {podiumRows.map((item) => (
                <div
                  key={item.rank}
                  className={`flex min-h-0 overflow-hidden rounded-xl border-[3px] bg-white dark:bg-[#111620] ${
                    showMinimap ? 'h-[50px] xl:h-[62px]' : ''
                  } ${item.borderClass}`}
                >
                  <div
                    className={`flex shrink-0 items-center justify-center select-none ${
                      showMinimap ? 'w-[44px] xl:w-[54px]' : 'w-[76px] xl:w-[104px]'
                    } ${item.badgeClass}`}
                  >
                    <span
                      className={`font-display font-extrabold leading-[0.82] tabular-nums ${
                        showMinimap
                          ? 'text-3xl xl:text-4xl'
                          : 'text-[clamp(3.5rem,min(5.8vw,10.5vh),7rem)]'
                      }`}
                    >
                      {item.rank}
                    </span>
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col justify-center px-2.5 xl:px-3.5">
                    <span
                      className={`truncate font-display font-extrabold tracking-[0.01em] leading-none ${
                        showMinimap
                          ? 'text-xl xl:text-2xl'
                          : 'text-[clamp(2rem,min(3.3vw,6.2vh),4.25rem)]'
                      } ${
                        item.player
                          ? 'text-slate-950 dark:text-white'
                          : 'text-slate-400 dark:text-[#8E9DB5]'
                      }`}
                    >
                      {item.player ?? 'Neurčené'}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </aside>
    </div>
  );
};
