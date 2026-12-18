/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { AlertTriangle, Check, Lock, SlidersHorizontal, Trophy, X } from 'lucide-react';
import {
  BracketFormat,
  Category,
  CategoryRules,
  GroupSizingMode,
  Lang,
  clamp,
  computeGroupPlan,
  validateCategoryRules,
} from '../types/tournament';

interface RulesModalProps {
  category: Category;
  playerCount: number;
  hasRecordedMatches: boolean;
  lang: Lang;
  onSave: (categoryId: string, rules: CategoryRules) => void;
  onClose: () => void;
}

export function RulesModal({
  category,
  playerCount,
  hasRecordedMatches,
  lang,
  onSave,
  onClose,
}: RulesModalProps) {
  const [draft, setDraft] = useState<CategoryRules>(() => ({ ...category.rules }));

  const validation = useMemo(
    () => validateCategoryRules(draft, playerCount, lang),
    [draft, playerCount, lang]
  );

  const plan = useMemo(
    () => computeGroupPlan(draft, playerCount, lang),
    [draft, playerCount, lang]
  );

  const isSk = lang === 'sk';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validation.valid) return;
    onSave(category.id, draft);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        onClick={onClose}
        className="fixed inset-0 bg-black/75 backdrop-blur-xs"
      />
      <div className="relative z-10 flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-lg border border-[#232634] bg-[#090a0f] shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[#232634] bg-[#0f1117] px-6 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs font-medium text-[#7c8194]">
              <SlidersHorizontal className="h-3.5 w-3.5 text-[#ff6b1a]" />
              <span>{isSk ? 'Pravidlá kategórie' : 'Category Rules'}</span>
            </div>
            <h2 className="mt-1 truncate font-['Archivo'] text-lg font-bold text-white">
              {category.name}
            </h2>
            <p className="mt-0.5 text-xs tabular-nums text-[#8b90a3]">
              {category.minAge}–{category.maxAge} {isSk ? 'rokov' : 'years'} ·{' '}
              {playerCount} {isSk ? 'aktívnych hráčov' : 'active players'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isSk ? 'Zavrieť' : 'Close'}
            className="rounded-md p-1.5 text-[#8b90a3] transition-colors hover:bg-[#232634] hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="flex flex-1 flex-col overflow-y-auto">
          <div className="space-y-6 px-6 py-5">
            {hasRecordedMatches && (
              <div className="flex items-start gap-2.5 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
                <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <span>
                  {isSk
                    ? 'V tejto kategórii už existujú zapísané zápasy. Zmena veľkosti skupín neprepíše už rozohrané skupiny.'
                    : 'Matches are already recorded in this category. Group sizing changes will not overwrite locked/started groups.'}
                </span>
              </div>
            )}

            {/* Section 1: Group Sizing Mode */}
            <div className="space-y-3">
              <h3 className="font-['Archivo'] text-sm font-bold text-white">
                {isSk ? 'Rozdelenie do skupín' : 'Group Sizing Mode'}
              </h3>

              <div className="grid grid-cols-3 gap-1.5 rounded-md border border-[#232634] bg-[#0f1117] p-1">
                {(
                  [
                    { id: 'auto', label: isSk ? 'Automaticky' : 'Auto' },
                    { id: 'fixed_count', label: isSk ? 'Počet skupín' : 'Fixed count' },
                    { id: 'fixed_size', label: isSk ? 'Hráči / skupina' : 'Fixed size' },
                  ] as Array<{ id: GroupSizingMode; label: string }>
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setDraft((prev) => ({ ...prev, sizingMode: mode.id }))}
                    className={`whitespace-nowrap rounded px-3 py-2 text-xs font-semibold transition-colors ${
                      draft.sizingMode === mode.id
                        ? 'bg-[#ff6b1a] text-[#090a0f]'
                        : 'text-[#8b90a3] hover:bg-[#1a1a1f] hover:text-white'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>

              {draft.sizingMode === 'auto' && (
                <div className="grid grid-cols-3 gap-3">
                  <label className="block">
                    <span className="mb-1.5 block text-xs text-[#8b90a3]">
                      {isSk ? 'Cieľová veľkosť' : 'Target size'}
                    </span>
                    <input
                      type="number"
                      min={2}
                      max={16}
                      value={draft.targetGroupSize}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          targetGroupSize: clamp(parseInt(e.target.value, 10) || 2, 2, 16),
                        }))
                      }
                      className="h-10 w-full rounded-md border border-[#232634] bg-[#141720] px-3 font-mono text-sm font-semibold tabular-nums text-white outline-none focus:border-[#ff6b1a]"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1.5 block text-xs text-[#8b90a3]">
                      {isSk ? 'Min. hráčov' : 'Min size'}
                    </span>
                    <input
                      type="number"
                      min={2}
                      max={12}
                      value={draft.minGroupSize}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          minGroupSize: clamp(parseInt(e.target.value, 10) || 2, 2, 12),
                        }))
                      }
                      className="h-10 w-full rounded-md border border-[#232634] bg-[#141720] px-3 font-mono text-sm font-semibold tabular-nums text-white outline-none focus:border-[#ff6b1a]"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1.5 block text-xs text-[#8b90a3]">
                      {isSk ? 'Max. hráčov' : 'Max size'}
                    </span>
                    <input
                      type="number"
                      min={2}
                      max={16}
                      value={draft.maxGroupSize}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          maxGroupSize: clamp(parseInt(e.target.value, 10) || 2, 2, 16),
                        }))
                      }
                      className="h-10 w-full rounded-md border border-[#232634] bg-[#141720] px-3 font-mono text-sm font-semibold tabular-nums text-white outline-none focus:border-[#ff6b1a]"
                    />
                  </label>
                </div>
              )}

              {draft.sizingMode === 'fixed_count' && (
                <div className="space-y-2">
                  <label className="block max-w-[220px]">
                    <span className="mb-1.5 block text-xs text-[#8b90a3]">
                      {isSk ? 'Presný počet skupín' : 'Exact number of groups'}
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={24}
                      value={draft.fixedGroupCount}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          fixedGroupCount: clamp(parseInt(e.target.value, 10) || 1, 1, 24),
                        }))
                      }
                      className="h-10 w-full rounded-md border border-[#232634] bg-[#141720] px-3 font-mono text-sm font-semibold tabular-nums text-white outline-none focus:border-[#ff6b1a]"
                    />
                  </label>
                  <p className="text-xs text-[#7c8194]">
                    {isSk
                      ? 'Hráči sa rozdelia čo najrovnomernejšie. Pri nepárnych počtoch sa zobrazí upozornenie.'
                      : 'Players are auto-balanced as evenly as possible, flagging uneven sizes.'}
                  </p>
                </div>
              )}

              {draft.sizingMode === 'fixed_size' && (
                <div className="space-y-2">
                  <label className="block max-w-[220px]">
                    <span className="mb-1.5 block text-xs text-[#8b90a3]">
                      {isSk ? 'Presný počet hráčov v skupine' : 'Exact players per group'}
                    </span>
                    <input
                      type="number"
                      min={2}
                      max={16}
                      value={draft.fixedGroupSize}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          fixedGroupSize: clamp(parseInt(e.target.value, 10) || 2, 2, 16),
                        }))
                      }
                      className="h-10 w-full rounded-md border border-[#232634] bg-[#141720] px-3 font-mono text-sm font-semibold tabular-nums text-white outline-none focus:border-[#ff6b1a]"
                    />
                  </label>
                  <p className="text-xs text-[#7c8194]">
                    {isSk
                      ? 'Vypočíta sa počet plných skupín. Zvyšní hráči zostanú označení ako nepriradení.'
                      : 'Computes full groups only; leftover players are flagged as unassigned.'}
                  </p>
                </div>
              )}
            </div>

            {/* Section 2: Play-off Settings */}
            <div className="space-y-4 border-t border-[#232634] pt-5">
              <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-2.5">
                  <Trophy className="h-4 w-4 text-[#ff6b1a]" />
                  <div>
                    <h3 className="font-['Archivo'] text-sm font-bold text-white">
                      {isSk ? 'Play-off fáza' : 'Play-off Stage'}
                    </h3>
                    <p className="text-xs text-[#7c8194]">
                      {isSk
                        ? 'Povoliť vyraďovací pavúk po dokončení skupín.'
                        : 'Enable knockout bracket once all groups finish.'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={draft.playoffEnabled}
                  onClick={() =>
                    setDraft((prev) => ({ ...prev, playoffEnabled: !prev.playoffEnabled }))
                  }
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${
                    draft.playoffEnabled
                      ? 'border-[#ff6b1a] bg-[#ff6b1a]'
                      : 'border-[#3f3f46] bg-[#141720]'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-[#090a0f] transition-transform ${
                      draft.playoffEnabled ? 'translate-x-6' : 'translate-x-1 bg-[#7c8194]'
                    }`}
                  />
                </button>
              </div>

              {draft.playoffEnabled && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className="mb-1.5 block text-xs text-[#8b90a3]">
                      {isSk ? 'Postupujúcich zo skupiny' : 'Qualifiers per group'}
                    </span>
                    <select
                      value={draft.qualifiersPerGroup}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          qualifiersPerGroup: Number(e.target.value),
                        }))
                      }
                      className="h-10 w-full rounded-md border border-[#232634] bg-[#141720] px-3 text-sm font-medium text-white outline-none focus:border-[#ff6b1a]"
                    >
                      {[1, 2, 3, 4].map((q) => (
                        <option key={q} value={q}>
                          {isSk ? `Top ${q} z každej skupiny` : `Top ${q} per group`}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block">
                    <span className="mb-1.5 block text-xs text-[#8b90a3]">
                      {isSk ? 'Formát pavúka' : 'Bracket format'}
                    </span>
                    <select
                      value={draft.bracketFormat}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          bracketFormat: e.target.value as BracketFormat,
                        }))
                      }
                      className="h-10 w-full rounded-md border border-[#232634] bg-[#141720] px-3 text-sm font-medium text-white outline-none focus:border-[#ff6b1a]"
                    >
                      <option value="single_elim">
                        {isSk ? 'Jednoduché vyraďovanie' : 'Single elimination'}
                      </option>
                      <option value="double_elim">
                        {isSk ? 'Dvojité vyraďovanie' : 'Double elimination'}
                      </option>
                      <option value="top_4">
                        {isSk ? 'Final Four (Top 4)' : 'Final Four (Top 4)'}
                      </option>
                    </select>
                  </label>
                </div>
              )}
            </div>

            {/* Live Preview Summary */}
            <div className="space-y-3 rounded-lg border border-[#232634] bg-[#0f1117] p-4">
              <div className="flex items-center justify-between text-xs font-medium text-[#8b90a3]">
                <span>{isSk ? 'Náhľad výsledného rozdelenia' : 'Live Group Plan Preview'}</span>
                <span className="font-mono tabular-nums text-white">
                  {plan.groupSizes.length > 0 ? plan.groupSizes.join(' · ') : '—'}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2.5 text-center">
                <div className="rounded border border-[#232634] bg-[#090a0f] py-2">
                  <div className="font-['Archivo'] text-xl font-bold tabular-nums text-white">
                    {plan.groupCount}
                  </div>
                  <div className="text-[10px] text-[#7c8194]">
                    {isSk ? 'Skupín' : 'Groups'}
                  </div>
                </div>
                <div className="rounded border border-[#232634] bg-[#090a0f] py-2">
                  <div className="font-['Archivo'] text-xl font-bold tabular-nums text-white">
                    {plan.totalMatches}
                  </div>
                  <div className="text-[10px] text-[#7c8194]">
                    {isSk ? 'Zápasov' : 'Matches'}
                  </div>
                </div>
                <div className="rounded border border-[#232634] bg-[#090a0f] py-2">
                  <div className="font-['Archivo'] text-xl font-bold tabular-nums text-[#ff6b1a]">
                    {draft.playoffEnabled ? plan.qualifiersCount : '—'}
                  </div>
                  <div className="text-[10px] text-[#7c8194]">
                    {isSk ? 'Do play-off' : 'Qualifiers'}
                  </div>
                </div>
              </div>

              {/* Validation Errors & Warnings */}
              {validation.errors.length > 0 && (
                <div className="space-y-1 rounded border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-300">
                  {validation.errors.map((err, i) => (
                    <div key={i} className="flex items-start gap-1.5">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{err}</span>
                    </div>
                  ))}
                </div>
              )}

              {(validation.warnings.length > 0 || plan.warnings.length > 0) && (
                <div className="space-y-1 rounded border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-200">
                  {Array.from(new Set([...validation.warnings, ...plan.warnings])).map((warn, i) => (
                    <div key={i} className="flex items-start gap-1.5">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                      <span>{warn}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Footer */}
          <div className="flex items-center justify-end gap-2.5 border-t border-[#232634] bg-[#0f1117] px-6 py-4">
            <button
              type="button"
              onClick={onClose}
              className="h-10 whitespace-nowrap rounded-md border border-[#232634] px-4 text-sm font-medium text-[#d4d4d8] transition-colors hover:bg-[#1a1a1f] hover:text-white"
            >
              {isSk ? 'Zrušiť' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={!validation.valid}
              className="inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-md bg-[#ff6b1a] px-5 text-sm font-semibold text-[#090a0f] transition-colors hover:bg-[#ea580c] disabled:opacity-40"
            >
              <Check className="h-4 w-4 stroke-[2.5]" />
              <span>{isSk ? 'Uložiť pravidlá' : 'Save rules'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
