import React from 'react';
import { FastForward, Minus, Plus, RotateCcw, Trophy, X } from 'lucide-react';
import {
  BracketMatch,
  BracketSize,
  KnockoutBracketState,
  MatchStatus,
} from '../types/tournament';
import { getRoundName } from '../data/initialPlayoff';

interface PlayoffEditorModalProps {
  bracket: KnockoutBracketState;
  activeFrontierRound: number;
  selectedMatchId: string | null;
  onSelectMatch: (id: string) => void;
  onClose: () => void;
  onChangeBracketSize: (size: BracketSize) => void;
  onUpdateMatch: (
    matchId: string,
    updater: (match: BracketMatch) => BracketMatch
  ) => void;
  onCompleteActiveRound: () => void;
  onResetPlayoff: () => void;
}

export const PlayoffEditorModal: React.FC<PlayoffEditorModalProps> = ({
  bracket,
  activeFrontierRound,
  selectedMatchId,
  onSelectMatch,
  onClose,
  onChangeBracketSize,
  onUpdateMatch,
  onCompleteActiveRound,
  onResetPlayoff,
}) => {
  if (!selectedMatchId) {
    return null;
  }

  const allMatches: BracketMatch[] = [
    ...bracket.rounds.flat(),
    bracket.thirdPlace,
  ];
  const activeMatch =
    allMatches.find((m) => m.id === selectedMatchId) ?? bracket.rounds[0][0];
  const hasBothPlayers = Boolean(activeMatch.player1 && activeMatch.player2);

  const frontierMatches = bracket.rounds[activeFrontierRound] ?? [];
  const nextRoundMatches = bracket.rounds[activeFrontierRound + 1] ?? [];
  const quickMatches: BracketMatch[] = [
    ...frontierMatches,
    ...nextRoundMatches,
    ...(activeFrontierRound >= bracket.rounds.length - 2
      ? [bracket.thirdPlace]
      : []),
  ];

  const activeRoundName = getRoundName(
    bracket.rounds[activeFrontierRound]?.length ?? 2
  );
  const finalMatch = bracket.rounds[bracket.rounds.length - 1]?.[0];
  const allTournamentDone =
    finalMatch?.status === MatchStatus.FINISHED &&
    finalMatch.score1 !== null &&
    finalMatch.score2 !== null &&
    finalMatch.score1 !== finalMatch.score2;

  const adjustSets = (field: 'score1' | 'score2', delta: number) => {
    onUpdateMatch(activeMatch.id, (m) => {
      const current = m[field] ?? 0;
      const next = Math.max(0, current + delta);
      const otherField = field === 'score1' ? 'score2' : 'score1';
      const otherCurrent = m[otherField] ?? 0;
      const autoFinished = next >= 3 && next !== otherCurrent;
      const setsSum = next + otherCurrent;
      return {
        ...m,
        [field]: next,
        [otherField]: m[otherField] === null ? 0 : m[otherField],
        points1: m.points1 ?? 0,
        points2: m.points2 ?? 0,
        currentSet: Math.max(1, setsSum + (autoFinished ? 0 : 1)),
        status: autoFinished
          ? MatchStatus.FINISHED
          : m.status === MatchStatus.CALLED
            ? MatchStatus.LIVE
            : m.status,
      };
    });
  };

  const adjustPoints = (field: 'points1' | 'points2', delta: number) => {
    onUpdateMatch(activeMatch.id, (m) => {
      const current = m[field] ?? 0;
      const next = Math.max(0, current + delta);
      const otherField = field === 'points1' ? 'points2' : 'points1';
      return {
        ...m,
        score1: m.score1 ?? 0,
        score2: m.score2 ?? 0,
        [field]: next,
        [otherField]: m[otherField] ?? 0,
        status: m.status === MatchStatus.CALLED ? MatchStatus.LIVE : m.status,
      };
    });
  };

  const adjustTable = (delta: number) => {
    onUpdateMatch(activeMatch.id, (m) => {
      const current = m.tableNumber ?? 0;
      const next = Math.max(0, Math.min(24, current + delta));
      return { ...m, tableNumber: next === 0 ? null : next };
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={`Úprava zápasu ${activeMatch.roundLabel}`}
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl overflow-hidden rounded-2xl border-2 border-slate-300 bg-white text-slate-950 dark:border-[#343E50] dark:bg-[#11151E] dark:text-white"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-slate-200 px-6 py-4 dark:border-[#242C3B]">
          <div className="flex items-center gap-3">
            <Trophy className="h-5 w-5 text-[#FF6B00]" />
            <div>
              <h2 className="text-xl font-extrabold tracking-tight">
                Pavúk play-off — živé skóre
              </h2>
              <p className="text-sm font-medium text-slate-600 dark:text-[#9AA6BA]">
                Upravte sety, body v sete aj podanie — po dokončení kola sa pavúk posunie ďalej.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 rounded-lg border border-slate-300 bg-slate-100 p-1 dark:border-[#2E3747] dark:bg-[#0B0E15]">
              {([4, 8, 16, 32] as BracketSize[]).map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => onChangeBracketSize(sz)}
                  className={`rounded-md px-2.5 py-1 font-mono text-xs font-extrabold transition-colors ${
                    bracket.size === sz
                      ? 'bg-[#FF6B00] text-[#050608]'
                      : 'text-slate-700 hover:text-slate-950 dark:text-[#CBD5E1] dark:hover:text-white'
                  }`}
                >
                  {sz}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Zavrieť úpravu pavúka"
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-300 text-slate-700 hover:border-[#FF6B00] dark:border-[#2E3747] dark:text-[#CBD5E1]"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Active Round Matches Picker */}
        <div className="flex items-center gap-2 overflow-x-auto border-b border-slate-200 px-6 py-3 dark:border-[#242C3B]">
          {quickMatches.map((m) => {
            const active = m.id === activeMatch.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => onSelectMatch(m.id)}
                className={`h-9 shrink-0 rounded-lg px-3 text-xs font-extrabold uppercase tracking-wider transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#FF6B00] text-[#050608]'
                    : 'border border-slate-300 bg-slate-100 text-slate-800 hover:border-[#FF6B00] dark:border-[#2E3747] dark:bg-[#171D29] dark:text-[#CBD5E1]'
                }`}
              >
                {m.isThirdPlace
                  ? 'O 3. miesto'
                  : `${m.roundLabel} #${m.matchIndex + 1}`}
              </button>
            );
          })}
        </div>

        <div className="p-6 space-y-5">
          {/* Table Assignment + Match Status */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="font-display text-3xl font-extrabold uppercase text-[#FF6B00]">
                {activeMatch.isThirdPlace
                  ? activeMatch.roundLabel
                  : `${activeMatch.roundLabel} #${activeMatch.matchIndex + 1}`}
              </span>

              <div className="flex items-center gap-2 ml-2">
                <span className="text-xs font-extrabold uppercase tracking-wider text-slate-500 dark:text-[#9AA6BA]">
                  Stôl
                </span>
                <button
                  type="button"
                  onClick={() => adjustTable(-1)}
                  aria-label="Znížiť číslo stola"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-300 bg-slate-100 hover:border-[#FF6B00] dark:border-[#2E3747] dark:bg-[#171D29]"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <span className="min-w-[38px] text-center font-mono text-xl font-extrabold tabular-nums text-[#D94E00] dark:text-[#FF851B]">
                  {activeMatch.tableNumber ?? '—'}
                </span>
                <button
                  type="button"
                  onClick={() => adjustTable(1)}
                  aria-label="Zvýšiť číslo stola"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-300 bg-slate-100 hover:border-[#FF6B00] dark:border-[#2E3747] dark:bg-[#171D29]"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex items-center gap-1 rounded-lg border border-slate-300 bg-slate-100 p-1 dark:border-[#2E3747] dark:bg-[#0B0E15]">
              {Object.values(MatchStatus).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() =>
                    onUpdateMatch(activeMatch.id, (m) => ({
                      ...m,
                      status,
                      score1: status === MatchStatus.LIVE ? m.score1 ?? 0 : m.score1,
                      score2: status === MatchStatus.LIVE ? m.score2 ?? 0 : m.score2,
                      points1: status === MatchStatus.LIVE ? m.points1 ?? 0 : m.points1,
                      points2: status === MatchStatus.LIVE ? m.points2 ?? 0 : m.points2,
                    }))
                  }
                  className={`rounded-md px-3 py-1.5 text-xs font-extrabold tracking-wide transition-colors whitespace-nowrap ${
                    activeMatch.status === status
                      ? 'bg-[#FF6B00] text-[#050608]'
                      : 'text-slate-700 hover:text-slate-950 dark:text-[#CBD5E1] dark:hover:text-white'
                  }`}
                >
                  {status}
                </button>
              ))}
            </div>
          </div>

          {/* Player Sets & Current Set Points Controls */}
          <div className="divide-y-2 divide-slate-200 rounded-xl border-2 border-slate-200 dark:divide-[#242C3B] dark:border-[#242C3B]">
            {[
              {
                idx: 1 as const,
                name: activeMatch.player1 ?? 'Neurčený hráč',
                sets: activeMatch.score1,
                points: activeMatch.points1,
                setField: 'score1' as const,
                ptField: 'points1' as const,
              },
              {
                idx: 2 as const,
                name: activeMatch.player2 ?? 'Neurčený hráč',
                sets: activeMatch.score2,
                points: activeMatch.points2,
                setField: 'score2' as const,
                ptField: 'points2' as const,
              },
            ].map((row) => (
              <div
                key={row.setField}
                className="flex flex-wrap items-center justify-between gap-4 px-5 py-4"
              >
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    disabled={!hasBothPlayers}
                    onClick={() =>
                      onUpdateMatch(activeMatch.id, (m) => ({
                        ...m,
                        serving: row.idx,
                      }))
                    }
                    className={`h-8 rounded-md px-2.5 text-xs font-extrabold uppercase tracking-wider transition-colors disabled:opacity-40 ${
                      activeMatch.serving === row.idx
                        ? 'bg-[#FF6B00] text-[#050608]'
                        : 'border border-slate-300 text-slate-500 hover:border-[#FF6B00] dark:border-[#2E3747] dark:text-[#9AA6BA]'
                    }`}
                  >
                    Podáva
                  </button>
                  <span className="text-xl font-extrabold">{row.name}</span>
                </div>

                <div className="flex items-center gap-5">
                  {/* Sets */}
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-[#9AA6BA]">
                      Sety
                    </span>
                    <button
                      type="button"
                      disabled={!hasBothPlayers}
                      onClick={() => adjustSets(row.setField, -1)}
                      aria-label={`Ubrať set pre ${row.name}`}
                      className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-300 bg-slate-100 hover:border-[#FF6B00] disabled:opacity-40 dark:border-[#2E3747] dark:bg-[#171D29]"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <span className="w-8 text-center font-mono text-2xl font-extrabold tabular-nums text-[#D94E00] dark:text-[#FF851B]">
                      {row.sets ?? '—'}
                    </span>
                    <button
                      type="button"
                      disabled={!hasBothPlayers}
                      onClick={() => adjustSets(row.setField, 1)}
                      aria-label={`Pridať set pre ${row.name}`}
                      className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-300 bg-slate-100 hover:border-[#FF6B00] disabled:opacity-40 dark:border-[#2E3747] dark:bg-[#171D29]"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>

                  {/* Current Set Points */}
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-[#9AA6BA]">
                      Body
                    </span>
                    <button
                      type="button"
                      disabled={!hasBothPlayers}
                      onClick={() => adjustPoints(row.ptField, -1)}
                      aria-label={`Ubrať bod pre ${row.name}`}
                      className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-300 bg-slate-100 hover:border-[#FF6B00] disabled:opacity-40 dark:border-[#2E3747] dark:bg-[#171D29]"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <span className="w-10 text-center font-mono text-2xl font-extrabold tabular-nums">
                      {row.points ?? '—'}
                    </span>
                    <button
                      type="button"
                      disabled={!hasBothPlayers}
                      onClick={() => adjustPoints(row.ptField, 1)}
                      aria-label={`Pridať bod pre ${row.name}`}
                      className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-300 bg-slate-100 hover:border-[#FF6B00] disabled:opacity-40 dark:border-[#2E3747] dark:bg-[#171D29]"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {!hasBothPlayers && (
            <p className="text-xs font-bold text-amber-700 dark:text-[#FFB340]">
              Najprv dokončite predchádzajúce zápasy, aby sa hráči automaticky posunuli sem.
            </p>
          )}

          {/* Footer Actions */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <button
              type="button"
              onClick={onResetPlayoff}
              className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-300 px-4 text-xs font-extrabold text-slate-700 hover:border-slate-500 dark:border-[#2E3747] dark:text-[#CBD5E1]"
            >
              <RotateCcw className="h-4 w-4" />
              <span>Obnoviť pavúk</span>
            </button>

            <div className="flex flex-wrap items-center gap-2.5">
              {!allTournamentDone && (
                <button
                  type="button"
                  onClick={onCompleteActiveRound}
                  className="inline-flex h-10 items-center gap-2 rounded-lg border-2 border-[#FF6B00] bg-[#FF6B00]/15 px-4 text-xs font-extrabold text-[#C84300] hover:bg-[#FF6B00]/25 dark:text-[#FF943D] whitespace-nowrap"
                >
                  <FastForward className="h-4 w-4" />
                  <span>Dokončiť kolo: {activeRoundName}</span>
                </button>
              )}

              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-10 items-center rounded-lg bg-[#FF6B00] px-5 text-xs font-extrabold text-[#050608] hover:opacity-90"
              >
                Hotovo — späť na projektor
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
