import { useCallback, useEffect, useMemo, useState } from 'react';
import { Eye } from 'lucide-react';
import {
  INITIAL_TABLES,
  INITIAL_TOURNAMENT_META,
} from './data/initialTournament';
import {
  MatchStatus,
  TableMatch,
  TablesPerPage,
  TournamentMeta,
  WallTheme,
} from './types/tournament';
import { TopProjectorBar } from './components/TopProjectorBar';
import { TableCard } from './components/TableCard';
import { BottomControlBar } from './components/BottomControlBar';
import { TableEditorModal } from './components/TableEditorModal';

const STORAGE_KEY_PREFS = 'choppa_projector_prefs_v1';

interface ProjectorPrefs {
  density: TablesPerPage;
  pageDuration: number;
  wallTheme: WallTheme;
}

function loadPrefs(): ProjectorPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_PREFS);
    if (!raw) {
      return { density: 4, pageDuration: 120, wallTheme: 'dark' };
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
        : 120;
    const wallTheme: WallTheme =
      parsed.wallTheme === 'light' ? 'light' : 'dark';
    return { density, pageDuration, wallTheme };
  } catch {
    return { density: 4, pageDuration: 120, wallTheme: 'dark' };
  }
}

export default function App() {
  const initialPrefs = useMemo(() => loadPrefs(), []);

  const [meta, setMeta] = useState<TournamentMeta>(INITIAL_TOURNAMENT_META);
  const [tables, setTables] = useState<TableMatch[]>(INITIAL_TABLES);
  const [density, setDensity] = useState<TablesPerPage>(initialPrefs.density);
  const [pageDuration, setPageDuration] = useState<number>(
    initialPrefs.pageDuration
  );
  const [wallTheme, setWallTheme] = useState<WallTheme>(initialPrefs.wallTheme);

  const [currentPage, setCurrentPage] = useState<number>(1);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [secondsRemaining, setSecondsRemaining] = useState<number>(
    initialPrefs.pageDuration
  );
  const [controlsHidden, setControlsHidden] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [selectedTableNumber, setSelectedTableNumber] = useState<number | null>(
    null
  );

  const totalPages = Math.max(1, Math.ceil(tables.length / density));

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
      const prefs: ProjectorPrefs = { density, pageDuration, wallTheme };
      localStorage.setItem(STORAGE_KEY_PREFS, JSON.stringify(prefs));
    } catch {
      // Ignore storage quota errors in restricted sandboxes
    }
  }, [density, pageDuration, wallTheme]);

  // Clamp currentPage when density changes
  useEffect(() => {
    setCurrentPage((prev) => Math.min(prev, totalPages));
  }, [totalPages]);

  // Auto-page rotation timer
  useEffect(() => {
    if (!isPlaying) {
      return;
    }
    const timer = window.setInterval(() => {
      setSecondsRemaining((prev) => {
        if (prev <= 1) {
          setCurrentPage((page) => (page >= totalPages ? 1 : page + 1));
          return pageDuration;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isPlaying, pageDuration, totalPages]);

  // Live set & match duration clocks for active matches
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

  const handleSelectPage = useCallback(
    (page: number) => {
      const clamped = Math.max(1, Math.min(totalPages, page));
      setCurrentPage(clamped);
      setSecondsRemaining(pageDuration);
    },
    [pageDuration, totalPages]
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
      if (selectedTableNumber !== null) {
        if (e.key === 'Escape') {
          setSelectedTableNumber(null);
        }
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        setIsPlaying((prev) => !prev);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleSelectPage(currentPage >= totalPages ? 1 : currentPage + 1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleSelectPage(currentPage <= 1 ? totalPages : currentPage - 1);
      } else if (e.key === 'h' || e.key === 'H') {
        setControlsHidden((prev) => !prev);
      } else if (e.key === 'f' || e.key === 'F') {
        handleToggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    currentPage,
    handleSelectPage,
    handleToggleFullscreen,
    selectedTableNumber,
    totalPages,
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

  const handleResetTournament = () => {
    setTables(INITIAL_TABLES);
    setMeta(INITIAL_TOURNAMENT_META);
    setCurrentPage(1);
    setSecondsRemaining(pageDuration);
  };

  const visibleTables = useMemo(() => {
    const start = (currentPage - 1) * density;
    return tables.slice(start, start + density);
  }, [currentPage, density, tables]);

  const gridClass =
    density === 2
      ? 'grid-cols-1 lg:grid-cols-2 grid-rows-2 lg:grid-rows-1'
      : density === 4
        ? 'grid-cols-1 md:grid-cols-2 grid-rows-4 md:grid-rows-2'
        : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3 grid-rows-6 md:grid-rows-3 xl:grid-rows-2';

  return (
    <div className="flex min-h-screen w-full flex-col bg-[#F1F5F9] text-slate-950 md:h-screen md:overflow-hidden dark:bg-[#050608] dark:text-white">
      {/* Top Broadcast Header */}
      <TopProjectorBar
        meta={meta}
        currentPage={currentPage}
        totalPages={totalPages}
        isPlaying={isPlaying}
        secondsRemaining={secondsRemaining}
      />

      {/* Main Wall Grid — Edge-to-Edge Wall Legibility */}
      <main className="flex-1 min-h-0 p-2 xl:p-2.5">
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
      </main>

      {/* Bottom Projector Control Bar (or Minimal Restore Button when Hidden) */}
      {!controlsHidden ? (
        <BottomControlBar
          meta={meta}
          isPlaying={isPlaying}
          onTogglePlay={() => setIsPlaying((prev) => !prev)}
          currentPage={currentPage}
          totalPages={totalPages}
          onSelectPage={handleSelectPage}
          pageDuration={pageDuration}
          secondsRemaining={secondsRemaining}
          onAdjustDuration={handleAdjustDuration}
          density={density}
          onChangeDensity={setDensity}
          wallTheme={wallTheme}
          onToggleTheme={() =>
            setWallTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))
          }
          isFullscreen={isFullscreen}
          onToggleFullscreen={handleToggleFullscreen}
          onHideControls={() => setControlsHidden(true)}
          onOpenTournamentPanel={() => setSelectedTableNumber(1)}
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

      {/* Operator Live Score & Queue Editor */}
      <TableEditorModal
        tables={tables}
        selectedTableNumber={selectedTableNumber}
        onSelectTable={setSelectedTableNumber}
        onClose={() => setSelectedTableNumber(null)}
        onUpdateTable={handleUpdateTable}
        onAdvanceQueue={handleAdvanceQueue}
        onResetTournament={handleResetTournament}
      />
    </div>
  );
}
