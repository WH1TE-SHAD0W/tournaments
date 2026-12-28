import React from 'react';
import { ArrowRight, Minus, Plus, RotateCcw, X } from 'lucide-react';
import { MatchStatus, TableMatch } from '../types/tournament';

interface TableEditorModalProps {
  tables: TableMatch[];
  selectedTableNumber: number | null;
  onSelectTable: (tableNumber: number) => void;
  onClose: () => void;
  onUpdateTable: (tableNumber: number, updater: (t: TableMatch) => TableMatch) => void;
  onAdvanceQueue: (tableNumber: number) => void;
  onResetTournament: () => void;
}

export const TableEditorModal: React.FC<TableEditorModalProps> = ({
  tables,
  selectedTableNumber,
  onSelectTable,
  onClose,
  onUpdateTable,
  onAdvanceQueue,
  onResetTournament,
}) => {
  if (selectedTableNumber === null) {
    return null;
  }

  const activeTable =
    tables.find((t) => t.tableNumber === selectedTableNumber) ?? tables[0];

  const adjustValue = (
    field: 'sets1' | 'sets2' | 'points1' | 'points2',
    delta: number
  ) => {
    onUpdateTable(activeTable.tableNumber, (t) => {
      const nextVal = Math.max(0, t[field] + delta);
      const updated: TableMatch = {
        ...t,
        status: t.status === MatchStatus.CALLED ? MatchStatus.LIVE : t.status,
        [field]: nextVal,
      };
      if (field === 'sets1' || field === 'sets2') {
        updated.currentSet = Math.min(
          t.bestOf,
          updated.sets1 + updated.sets2 + 1
        );
      }
      return updated;
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={`Úprava stola ${activeTable.tableNumber}`}
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl overflow-hidden rounded-2xl border-2 border-slate-300 bg-white text-slate-950 dark:border-[#343E50] dark:bg-[#11151E] dark:text-white"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b-2 border-slate-200 px-6 py-4 dark:border-[#242C3B]">
          <div>
            <h2 className="text-xl font-extrabold tracking-tight">
              Ovládanie skóre a stolov
            </h2>
            <p className="mt-0.5 text-sm font-medium text-slate-600 dark:text-[#9AA6BA]">
              Upravte body, sety, podanie alebo posuňte ďalší zápas z radu.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Zavrieť ovládanie stolov"
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-300 text-slate-700 hover:border-[#FF6B00] hover:text-slate-950 dark:border-[#2E3747] dark:text-[#CBD5E1] dark:hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Table Picker Row */}
        <div className="flex items-center gap-2 overflow-x-auto border-b border-slate-200 px-6 py-3 dark:border-[#242C3B]">
          {tables.map((t) => {
            const active = t.tableNumber === activeTable.tableNumber;
            return (
              <button
                key={t.tableNumber}
                type="button"
                onClick={() => onSelectTable(t.tableNumber)}
                className={`h-10 shrink-0 rounded-lg px-3.5 font-mono text-sm font-extrabold tabular-nums transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#FF6B00] text-[#050608]'
                    : 'border border-slate-300 bg-slate-100 text-slate-800 hover:border-[#FF6B00] dark:border-[#2E3747] dark:bg-[#171D29] dark:text-[#CBD5E1]'
                }`}
              >
                Stôl {t.tableNumber}
              </button>
            );
          })}
        </div>

        {/* Selected Table Controls */}
        <div className="p-6 space-y-5">
          {/* Status & Match Format Selector */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-baseline gap-3">
              <span className="font-display text-4xl font-extrabold text-[#FF6B00] tabular-nums">
                STÔL {activeTable.tableNumber}
              </span>
              <span className="text-base font-bold text-slate-600 dark:text-[#9AA6BA]">
                {activeTable.group} · Set {activeTable.currentSet}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 rounded-lg border border-slate-300 bg-slate-100 p-1 dark:border-[#2E3747] dark:bg-[#0B0E15]">
                {([3, 5] as const).map((bo) => (
                  <button
                    key={bo}
                    type="button"
                    onClick={() =>
                      onUpdateTable(activeTable.tableNumber, (t) => ({
                        ...t,
                        bestOf: bo,
                      }))
                    }
                    className={`rounded-md px-2.5 py-1.5 font-mono text-xs font-extrabold transition-colors whitespace-nowrap ${
                      activeTable.bestOf === bo
                        ? 'bg-[#FF6B00] text-[#050608]'
                        : 'text-slate-700 hover:text-slate-950 dark:text-[#CBD5E1] dark:hover:text-white'
                    }`}
                  >
                    Z {bo}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1 rounded-lg border border-slate-300 bg-slate-100 p-1 dark:border-[#2E3747] dark:bg-[#0B0E15]">
                {Object.values(MatchStatus).map((status) => {
                  const active = activeTable.status === status;
                  return (
                    <button
                      key={status}
                      type="button"
                      onClick={() =>
                        onUpdateTable(activeTable.tableNumber, (t) => ({
                          ...t,
                          status,
                        }))
                      }
                      className={`rounded-md px-3 py-1.5 text-xs font-extrabold tracking-wide transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-[#FF6B00] text-[#050608]'
                          : 'text-slate-700 hover:text-slate-950 dark:text-[#CBD5E1] dark:hover:text-white'
                      }`}
                    >
                      {status}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Player Score Rows */}
          <div className="divide-y-2 divide-slate-200 rounded-xl border-2 border-slate-200 dark:divide-[#242C3B] dark:border-[#242C3B]">
            {[
              {
                idx: 1 as const,
                name: activeTable.player1,
                sets: activeTable.sets1,
                points: activeTable.points1,
                setKey: 'sets1' as const,
                ptKey: 'points1' as const,
              },
              {
                idx: 2 as const,
                name: activeTable.player2,
                sets: activeTable.sets2,
                points: activeTable.points2,
                setKey: 'sets2' as const,
                ptKey: 'points2' as const,
              },
            ].map((row) => (
              <div
                key={row.setKey}
                className="flex flex-wrap items-center justify-between gap-4 px-5 py-4"
              >
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateTable(activeTable.tableNumber, (t) => ({
                        ...t,
                        serving: row.idx,
                      }))
                    }
                    title="Nastaviť podanie"
                    className={`h-8 rounded-md px-2.5 text-xs font-extrabold uppercase tracking-wider transition-colors ${
                      activeTable.serving === row.idx
                        ? 'bg-[#FF6B00] text-[#050608]'
                        : 'border border-slate-300 text-slate-500 hover:border-[#FF6B00] dark:border-[#2E3747] dark:text-[#9AA6BA]'
                    }`}
                  >
                    Podáva
                  </button>
                  <span className="text-xl font-extrabold">{row.name}</span>
                </div>

                <div className="flex items-center gap-6">
                  {/* Sets */}
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-[#9AA6BA]">
                      Sety
                    </span>
                    <button
                      type="button"
                      onClick={() => adjustValue(row.setKey, -1)}
                      aria-label={`Ubrať set pre ${row.name}`}
                      className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-300 bg-slate-100 hover:border-[#FF6B00] dark:border-[#2E3747] dark:bg-[#171D29]"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <span className="w-8 text-center font-mono text-2xl font-extrabold tabular-nums text-[#D94E00] dark:text-[#FF851B]">
                      {row.sets}
                    </span>
                    <button
                      type="button"
                      onClick={() => adjustValue(row.setKey, 1)}
                      aria-label={`Pridať set pre ${row.name}`}
                      className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-300 bg-slate-100 hover:border-[#FF6B00] dark:border-[#2E3747] dark:bg-[#171D29]"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>

                  {/* Points */}
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-[#9AA6BA]">
                      Body
                    </span>
                    <button
                      type="button"
                      onClick={() => adjustValue(row.ptKey, -1)}
                      aria-label={`Ubrať bod pre ${row.name}`}
                      className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-300 bg-slate-100 hover:border-[#FF6B00] dark:border-[#2E3747] dark:bg-[#171D29]"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                    <span className="w-10 text-center font-mono text-2xl font-extrabold tabular-nums">
                      {row.points}
                    </span>
                    <button
                      type="button"
                      onClick={() => adjustValue(row.ptKey, 1)}
                      aria-label={`Pridať bod pre ${row.name}`}
                      className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-300 bg-slate-100 hover:border-[#FF6B00] dark:border-[#2E3747] dark:bg-[#171D29]"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Actions */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <button
              type="button"
              onClick={onResetTournament}
              className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-300 px-4 text-xs font-extrabold text-slate-700 hover:border-slate-500 dark:border-[#2E3747] dark:text-[#CBD5E1]"
            >
              <RotateCcw className="h-4 w-4" />
              <span>Obnoviť pôvodný stav</span>
            </button>

            <div className="flex items-center gap-3">
              <button
                type="button"
                disabled={activeTable.queue.length === 0}
                onClick={() => onAdvanceQueue(activeTable.tableNumber)}
                className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#FF6B00] px-4 text-xs font-extrabold text-[#050608] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
              >
                <span>Ukončiť a posunúť ďalší zápas</span>
                <ArrowRight className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-10 items-center rounded-lg border border-slate-300 px-4 text-xs font-extrabold text-slate-900 hover:border-[#FF6B00] dark:border-[#2E3747] dark:text-white"
              >
                Späť na projektor
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
