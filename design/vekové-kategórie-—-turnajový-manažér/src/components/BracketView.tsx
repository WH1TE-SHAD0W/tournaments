/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { CheckCircle2, Trophy, Users } from 'lucide-react';
import {
  Category,
  Lang,
  TournamentGroup,
  areAllCategoryGroupsFinished,
  buildPlayoffBracket,
  formatRulesSummary,
} from '../types/tournament';

interface BracketViewProps {
  categories: Category[];
  groups: TournamentGroup[];
  lang: Lang;
  onGeneratePlayoff: (categoryId: string) => void;
  onOpenGroups: (categoryId: string) => void;
}

export function BracketView({
  categories,
  groups,
  lang,
  onGeneratePlayoff,
  onOpenGroups,
}: BracketViewProps) {
  const isSk = lang === 'sk';
  const playoffCategories = categories.filter((c) => c.rules.playoffEnabled);

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#7c8194]">
          {isSk ? 'VYRAĎOVACIA FÁZA' : 'KNOCKOUT STAGE'}
        </div>
        <h1 className="font-['Archivo'] text-2xl font-extrabold tracking-[-0.02em] text-white sm:text-[32px]">
          {isSk ? 'Play-off pavúk' : 'Play-off Bracket'}
        </h1>
        <p className="text-sm text-[#8b90a3]">
          {isSk
            ? 'Prehľad postupových pavúkov pre kategórie s povoleným play-off.'
            : 'Overview of knockout brackets for categories with play-off enabled.'}
        </p>
      </div>

      {playoffCategories.length === 0 ? (
        <div className="rounded-xl border border-[#232634] bg-[#0f1117] px-6 py-16 text-center">
          <Trophy className="mx-auto h-8 w-8 text-[#52586e]" />
          <p className="mt-3 text-sm font-medium text-[#d4d7e2]">
            {isSk
              ? 'Žiadna kategória nemá povolené play-off.'
              : 'No categories currently have play-off enabled.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {playoffCategories.map((cat) => {
            const catGroups = groups.filter((g) => g.categoryId === cat.id);
            const allFinished = areAllCategoryGroupsFinished(catGroups);
            const bracket = cat.playoffGenerated ? buildPlayoffBracket(cat, catGroups) : [];

            return (
              <article
                key={cat.id}
                className={`flex flex-col justify-between rounded-xl border p-5 ${
                  cat.playoffGenerated
                    ? 'rally-hero-card'
                    : 'border-[#232634] bg-[#0f1117]'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#7c8194]">
                    <span>{formatRulesSummary(cat.rules, lang)}</span>
                    <span
                      className={
                        cat.playoffGenerated
                          ? 'text-emerald-400'
                          : allFinished
                            ? 'text-[#ff6b1a]'
                            : 'text-[#7c8194]'
                      }
                    >
                      {cat.playoffGenerated
                        ? isSk
                          ? 'Vygenerované'
                          : 'Generated'
                        : allFinished
                          ? isSk
                            ? 'Pripravené'
                            : 'Ready'
                          : isSk
                            ? 'Čaká na skupiny'
                            : 'Waiting on groups'}
                    </span>
                  </div>

                  <div className="mt-2 flex items-center justify-between gap-3">
                    <h2 className="font-['Archivo'] text-xl font-bold text-white">{cat.name}</h2>
                    <span className="font-mono text-xs tabular-nums text-[#8b90a3]">
                      {catGroups.length} {isSk ? 'sk.' : 'gr.'}
                    </span>
                  </div>

                  {bracket.length > 0 ? (
                    <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {bracket.map((pair) => (
                        <div
                          key={pair.id}
                          className="rounded-md border border-[#262936] bg-[#090a0f] px-3 py-2.5 text-xs"
                        >
                          <div className="mb-1 flex items-center gap-1.5 font-mono text-[10px] font-semibold text-[#ff6b1a]">
                            <CheckCircle2 className="h-3 w-3" />
                            <span>{pair.seedLabel}</span>
                          </div>
                          <div className="truncate font-semibold text-white">{pair.homeName}</div>
                          <div className="my-0.5 text-[10px] text-[#52586e]">vs</div>
                          <div className="truncate font-semibold text-white">{pair.awayName}</div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-3 text-xs text-[#8b90a3]">
                      {allFinished
                        ? isSk
                          ? 'Všetky skupiny sú dokončené. Môžete vygenerovať vyraďovací pavúk.'
                          : 'All groups are finished. Ready to generate the knockout bracket.'
                        : isSk
                          ? 'Dokončite všetky zápasy v skupinách, aby sa odomklo generovanie pavúka.'
                          : 'Complete all group matches to unlock bracket generation.'}
                    </p>
                  )}
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[#1f222d] pt-3.5">
                  <button
                    type="button"
                    onClick={() => onOpenGroups(cat.id)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[#262936] bg-[#141720] px-3 text-xs font-semibold text-white hover:border-[#3c4257]"
                  >
                    <Users className="h-3.5 w-3.5 text-[#8b90a3]" />
                    <span>{isSk ? 'Otvoriť skupiny' : 'Open groups'}</span>
                  </button>

                  {!cat.playoffGenerated && (
                    <button
                      type="button"
                      disabled={!allFinished}
                      onClick={() => onGeneratePlayoff(cat.id)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[#ff6b1a] px-3.5 text-xs font-semibold text-[#09090b] transition-colors hover:bg-[#ea580c] disabled:opacity-35"
                    >
                      <Trophy className="h-3.5 w-3.5" />
                      <span>{isSk ? 'Vygenerovať play-off' : 'Generate Play-off'}</span>
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
