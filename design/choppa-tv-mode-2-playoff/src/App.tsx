import { useCallback, useEffect, useMemo, useState } from 'react';
import { Eye } from 'lucide-react';
import {
  INITIAL_TABLES,
  INITIAL_TOURNAMENT_META,
} from './data/initialTournament';
import {
  completeRoundMatches,
  createInitialBracket,
  resolveKnockoutBracket,
} from './data/initialPlayoff';
import {
  BoardView,
  BracketMatch,
  BracketSize,
  KnockoutBracketState,
  MatchStatus,
  TableMatch,
  TablesPerPage,
  TournamentMeta,
  WallTheme,
} from './types/tournament';
import { TopProjectorBar } from './components/TopProjectorBar';
import { TableCard } from './components/TableCard';
import { PlayoffBracketView } from './components/PlayoffBracketView';
import { BottomControlBar } from './components/BottomControlBar';
import { TableEditorModal } from './components/TableEditorModal';
import { PlayoffEditorModal } from './components/PlayoffEditorModal';

const STORAGE_KEY_PREFS = 'choppa_projector_prefs_v3';

interface ProjectorPrefs {
  density: TablesPerPage;
  pageDuration: number;
  wallTheme: WallTheme;
  bracketSize: BracketSize;
}

function loadPrefs(): ProjectorPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_PREFS);
    if (!raw) {
      return { density: 4, pageDuration: 40, wallTheme: 'dark', bracketSize: 32 };
    }
    const parsed = JSON.parse(raw) as Partial<ProjectorPrefs>;
    const density: TablesPerPage =
      parsed.density === 2 || parsed.density === 4 || parsed.density === 6
        ? parsed.density
        : 4;
    const pageDuration =
      typeof parsed.pageDuration === 'number' &&
      parsed.pageDuration >= 10 &&
      parsed.pageDuration <= 300
        ? parsed.pageDuration
        : 40;
    const wallTheme: WallTheme =
      parsed.wallTheme === 'light' ? 'light' : 'dark';
    const bracketSize: BracketSize =
      parsed.bracketSize === 4 ||
      parsed.bracketSize === 8 ||
      parsed.bracketSize === 16 ||
      parsed.bracketSize === 32
        ? parsed.bracketSize
        : 32;
    return { density, pageDuration, wallTheme, bracketSize };
  } catch {
    return { density: 4, pageDuration: 40, wallTheme: 'dark', bracketSize: 32 };
  }
}

export default function App() {
  const initialPrefs = useMemo(() => loadPrefs(), []);

  const [meta, setMeta] = useState<TournamentMeta>(INITIAL_TOURNAMENT_META);
  const [tables, setTables] = useState<TableMatch[]>(INITIAL_TABLES);
  const [rawPlayoff, setRawPlayoff] = useState<KnockoutBracketState>(() =>
    createInitialBracket(initialPrefs.bracketSize)
  );
  const [density, setDensity] = useState<TablesPerPage>(initialPrefs.density);
  const [pageDuration, setPageDuration] = useState<number>(
    initialPrefs.pageDuration
  );
  const [wallTheme, setWallTheme] = useState<WallTheme>(initialPrefs.wallTheme);

  const {
    bracket: resolvedPlayoff,
    standings,
    activeFrontierRound,
    slides: playoffSlides,
  } = useMemo(() => resolveKnockoutBracket(rawPlayoff), [rawPlayoff]);

  const tablePageCount = Math.max(1, Math.ceil(tables.length / density));
  const totalSlides = tablePageCount + playoffSlides.length;

  // Start on first Play-off slide so the 32-player 4-match wall + minimap is immediately visible
  const [activeSlideIndex, setActiveSlideIndex] = useState<number>(
    tablePageCount
  );
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [secondsRemaining, setSecondsRemaining] = useState<number>(
    initialPrefs.pageDuration
  );
  const [controlsHidden, setControlsHidden] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [selectedTableNumber, setSelectedTableNumber] = useState<number | null>(
    null
  );
  const [selectedPlayoffMatchId, setSelectedPlayoffMatchId] = useState<
    string | null
  >(null);

  const activeView: BoardView =
    activeSlideIndex >= tablePageCount ? 'playoff' : 'tables';
  const currentTablePage = Math.min(activeSlideIndex + 1, tablePageCount);
  const playoffSliceIndex = Math.max(
    0,
    Math.min(playoffSlides.length - 1, activeSlideIndex - tablePageCount)
  );
  const activePlayoffSlide = playoffSlides[playoffSliceIndex] ?? playoffSlides[0];

  const slideItems = useMemo(() => {
    const items: { shortLabel: string; title: string }[] = [];
    for (let i = 1; i <= tablePageCount; i++) {
      items.push({
        shortLabel: String(i),
        title: `Práve pri stole — Strana ${i}`,
      });
    }
    playoffSlides.forEach((slide, idx) => {
      items.push({
        shortLabel: playoffSlides.length > 1 ? `P${idx + 1}` : 'P',
        title: `Pavúk play-off — ${slide.label}`,
      });
    });
    return items;
  }, [playoffSlides, tablePageCount]);

  // Sync Tailwind dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (wallTheme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [wallTheme]);

  // Persist projector preferences
  useEffect(() => {
    try {
      const prefs: ProjectorPrefs = {
        density,
        pageDuration,
        wallTheme,
        bracketSize: rawPlayoff.size,
      };
      localStorage.setItem(STORAGE_KEY_PREFS, JSON.stringify(prefs));
    } catch {
      // Ignore storage errors
    }
  }, [density, pageDuration, rawPlayoff.size, wallTheme]);

  // Clamp slide index when density or active Play-off round slice count changes
  useEffect(() => {
    setActiveSlideIndex((prev) => Math.min(prev, totalSlides - 1));
  }, [totalSlides]);

  // Auto-slide rotation timer across Tables pages & all active 4-match Play-off slices
  useEffect(() => {
    if (!isPlaying) {
      return;
    }
    const timer = window.setInterval(() => {
      setSecondsRemaining((prev) => {
        if (prev <= 1) {
          setActiveSlideIndex((slide) => (slide + 1) % totalSlides);
          return pageDuration;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isPlaying, pageDuration, totalSlides]);

  // Live set & match duration clocks for active table matches
  useEffect(() => {
    const clock = window.setInterval(() => {
      setTables((prev) =>
        prev.map((t) =>
          t.status === MatchStatus.LIVE
            ? {
                ...t,
                setDurationSec: t.setDurationSec + 1,
                matchDurationSec: t.matchDurationSec + 1,
              }
            : t
        )
      );
    }, 1000);
    return () => window.clearInterval(clock);
  }, []);

  // Track browser fullscreen state
  useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () =>
      document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

  const handleSelectSlide = useCallback(
    (slideIndex: number) => {
      const clamped = Math.max(0, Math.min(totalSlides - 1, slideIndex));
      setActiveSlideIndex(clamped);
      setSecondsRemaining(pageDuration);
    },
    [pageDuration, totalSlides]
  );

  const handleChangeView = useCallback(
    (view: BoardView) => {
      if (view === 'playoff') {
        handleSelectSlide(tablePageCount);
      } else {
        handleSelectSlide(0);
      }
    },
    [handleSelectSlide, tablePageCount]
  );

  const handleToggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {
        // Fullscreen may be disallowed in embedded previews
      });
    } else {
      document.exitFullscreen?.().catch(() => {
        // Ignore exit errors
      });
    }
  }, []);

  // Keyboard shortcuts for hall projector operators
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (selectedTableNumber !== null || selectedPlayoffMatchId !== null) {
        if (e.key === 'Escape') {
          setSelectedTableNumber(null);
          setSelectedPlayoffMatchId(null);
        }
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        setIsPlaying((prev) => !prev);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleSelectSlide((activeSlideIndex + 1) % totalSlides);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleSelectSlide((activeSlideIndex - 1 + totalSlides) % totalSlides);
      } else if (e.key === 'h' || e.key === 'H') {
        setControlsHidden((prev) => !prev);
      } else if (e.key === 'f' || e.key === 'F') {
        handleToggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeSlideIndex,
    handleSelectSlide,
    handleToggleFullscreen,
    selectedPlayoffMatchId,
    selectedTableNumber,
    totalSlides,
  ]);

  const handleAdjustDuration = (delta: number) => {
    setPageDuration((prev) => {
      const next = Math.max(10, Math.min(300, prev + delta));
      setSecondsRemaining(next);
      return next;
    });
  };

  const handleUpdateTable = (
    tableNumber: number,
    updater: (table: TableMatch) => TableMatch
  ) => {
    setTables((prev) =>
      prev.map((t) => (t.tableNumber === tableNumber ? updater(t) : t))
    );
  };

  const handleAdvanceQueue = (tableNumber: number) => {
    setTables((prev) =>
      prev.map((t) => {
        if (t.tableNumber !== tableNumber || t.queue.length === 0) {
          return t;
        }
        const [nextMatch, ...restQueue] = t.queue;
        return {
          ...t,
          player1: nextMatch.player1,
          player2: nextMatch.player2,
          group: nextMatch.group,
          sets1: 0,
          sets2: 0,
          points1: 0,
          points2: 0,
          currentSet: 1,
          serving: 1,
          setDurationSec: 0,
          matchDurationSec: 0,
          status: MatchStatus.CALLED,
          queue: restQueue,
        };
      })
    );
    setMeta((prev) => ({
      ...prev,
      completedMatches: Math.min(prev.totalMatches, prev.completedMatches + 1),
    }));
  };

  const handleChangeBracketSize = (size: BracketSize) => {
    setRawPlayoff(createInitialBracket(size));
    setSelectedPlayoffMatchId(null);
    setActiveSlideIndex(tablePageCount);
    setSecondsRemaining(pageDuration);
  };

  const handleUpdatePlayoffMatch = (
    matchId: string,
    updater: (match: BracketMatch) => BracketMatch
  ) => {
    setRawPlayoff((prev) => {
      if (matchId === prev.thirdPlace.id) {
        return { ...prev, thirdPlace: updater(prev.thirdPlace) };
      }
      return {
        ...prev,
        rounds: prev.rounds.map((round) =>
          round.map((m) => (m.id === matchId ? updater(m) : m))
        ),
      };
    });
  };

  const handleCompleteActivePlayoffRound = () => {
    const semiRoundIndex = Math.max(0, resolvedPlayoff.rounds.length - 2);
    const semiDone = resolvedPlayoff.rounds[semiRoundIndex].every(
      (m) =>
        m.status === MatchStatus.FINISHED &&
        m.score1 !== null &&
        m.score2 !== null &&
        m.score1 !== m.score2
    );
    const targetRound =
      activeFrontierRound === semiRoundIndex && semiDone
        ? resolvedPlayoff.rounds.length - 1
        : activeFrontierRound;

    setRawPlayoff((prev) => completeRoundMatches(prev, targetRound));
    setActiveSlideIndex(tablePageCount);
    setSecondsRemaining(pageDuration);
  };

  const handleResetTournament = () => {
    setTables(INITIAL_TABLES);
    setMeta(INITIAL_TOURNAMENT_META);
    setSecondsRemaining(pageDuration);
  };

  const handleResetPlayoff = () => {
    setRawPlayoff(createInitialBracket(rawPlayoff.size));
    setActiveSlideIndex(tablePageCount);
  };

  const finalMatch = resolvedPlayoff.rounds[resolvedPlayoff.rounds.length - 1]?.[0];
  const canAdvancePlayoffRound = !(
    finalMatch?.status === MatchStatus.FINISHED &&
    finalMatch.score1 !== null &&
    finalMatch.score2 !== null &&
    finalMatch.score1 !== finalMatch.score2
  );

  const visibleTables = useMemo(() => {
    const start = (currentTablePage - 1) * density;
    return tables.slice(start, start + density);
  }, [currentTablePage, density, tables]);

  const gridClass =
    density === 2
      ? 'grid-cols-1 lg:grid-cols-2 grid-rows-2 lg:grid-rows-1'
      : density === 4
        ? 'grid-cols-1 md:grid-cols-2 grid-rows-4 md:grid-rows-2'
        : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3 grid-rows-6 md:grid-rows-3 xl:grid-rows-2';

  return (
    <div className="flex min-h-screen w-full flex-col bg-[#F1F5F9] text-slate-950 lg:h-screen lg:overflow-hidden dark:bg-[#050608] dark:text-white">
      {/* Top Broadcast Header */}
      <TopProjectorBar
        meta={meta}
        activeView={activeView}
        currentPage={currentTablePage}
        totalPages={tablePageCount}
        activePlayoffSlide={activePlayoffSlide}
        isPlaying={isPlaying}
        secondsRemaining={secondsRemaining}
      />

      {/* Main Wall Viewport */}
      <main className="flex-1 min-h-0 p-2 xl:p-2.5">
        {activeView === 'playoff' && activePlayoffSlide ? (
          <PlayoffBracketView
            bracket={resolvedPlayoff}
            standings={standings}
            activeSlide={activePlayoffSlide}
            allPlayoffSlides={playoffSlides}
            onSelectPlayoffSlice={(sliceIdx) =>
              handleSelectSlide(tablePageCount + sliceIdx)
            }
            onSelectMatch={(matchId) => setSelectedPlayoffMatchId(matchId)}
          />
        ) : (
          <div className={`grid h-full w-full gap-2.5 xl:gap-3 ${gridClass}`}>
            {visibleTables.map((table) => (
              <TableCard
                key={table.tableNumber}
                table={table}
                density={density}
                onSelect={(num) => setSelectedTableNumber(num)}
              />
            ))}
          </div>
        )}
      </main>

      {/* Bottom Projector Control Bar */}
      {!controlsHidden ? (
        <BottomControlBar
          meta={meta}
          activeView={activeView}
          onChangeView={handleChangeView}
          isPlaying={isPlaying}
          onTogglePlay={() => setIsPlaying((prev) => !prev)}
          activeSlideIndex={activeSlideIndex}
          slideItems={slideItems}
          onSelectSlide={handleSelectSlide}
          pageDuration={pageDuration}
          secondsRemaining={secondsRemaining}
          onAdjustDuration={handleAdjustDuration}
          density={density}
          onChangeDensity={(nextDensity) => {
            setDensity(nextDensity);
            if (activeView === 'tables') {
              setActiveSlideIndex(0);
            }
          }}
          bracketSize={rawPlayoff.size}
          onChangeBracketSize={handleChangeBracketSize}
          onCompleteActivePlayoffRound={handleCompleteActivePlayoffRound}
          canAdvancePlayoffRound={canAdvancePlayoffRound}
          wallTheme={wallTheme}
          onToggleTheme={() =>
            setWallTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))
          }
          isFullscreen={isFullscreen}
          onToggleFullscreen={handleToggleFullscreen}
          onHideControls={() => setControlsHidden(true)}
          onOpenEditor={() => {
            if (activeView === 'playoff') {
              const firstVisible =
                resolvedPlayoff.rounds[activePlayoffSlide.anchorRoundIndex]?.[
                  activePlayoffSlide.startMatchIndex
                ];
              setSelectedPlayoffMatchId(firstVisible?.id ?? 'r0-m0');
            } else {
              setSelectedTableNumber(1);
            }
          }}
        />
      ) : (
        <button
          type="button"
          onClick={() => setControlsHidden(false)}
          aria-label="Zobraziť ovládaciu lištu"
          className="fixed bottom-4 right-4 z-40 inline-flex h-11 items-center gap-2 rounded-lg border-2 border-slate-400 bg-white/95 px-3.5 text-xs font-extrabold text-slate-950 opacity-60 transition-opacity hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF6B00] dark:border-[#343E50] dark:bg-[#11151E]/95 dark:text-white"
        >
          <Eye className="h-4 w-4" />
          <span>Ovládanie</span>
        </button>
      )}

      {/* Live Table Score Editor */}
      <TableEditorModal
        tables={tables}
        selectedTableNumber={selectedTableNumber}
        onSelectTable={setSelectedTableNumber}
        onClose={() => setSelectedTableNumber(null)}
        onUpdateTable={handleUpdateTable}
        onAdvanceQueue={handleAdvanceQueue}
        onResetTournament={handleResetTournament}
      />

      {/* Scalable Play-off Bracket Match Editor */}
      <PlayoffEditorModal
        bracket={resolvedPlayoff}
        activeFrontierRound={activeFrontierRound}
        selectedMatchId={selectedPlayoffMatchId}
        onSelectMatch={setSelectedPlayoffMatchId}
        onClose={() => setSelectedPlayoffMatchId(null)}
        onChangeBracketSize={handleChangeBracketSize}
        onUpdateMatch={handleUpdatePlayoffMatch}
        onCompleteActiveRound={handleCompleteActivePlayoffRound}
        onResetPlayoff={handleResetPlayoff}
      />
    </div>
  );
}
