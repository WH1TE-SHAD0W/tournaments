/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  CalendarDays,
  Check,
  GripVertical,
  Lock,
  MoveRight,
  Pin,
  RefreshCw,
  Shuffle,
  SlidersHorizontal,
  Trophy,
  Unlock,
  Users,
} from 'lucide-react';
import {
  Category,
  CategoryStage,
  GroupPlayerSlot,
  Lang,
  Player,
  TournamentGroup,
  areAllCategoryGroupsFinished,
  buildPlayoffBracket,
  computeGroupStandings,
  countCategoryRecordedMatches,
  formatRulesSummary,
  hasGroupStartedMatches,
} from '../types/tournament';

interface GroupsViewProps {
  categories: Category[];
  groups: TournamentGroup[];
  playersById: Map<number, Player>;
  unassignedByCategory: Record<string, number[]>;
  selectedCategoryId: string; // 'all' or category.id
  lang: Lang;
  stageLabels: Record<CategoryStage, string>;
  onSelectCategory: (categoryId: string) => void;
  onRefresh: (categoryId: string) => void;
  onAutoAssign: (categoryId: string) => void;
  onOpenRules: (categoryId: string) => void;
  onToggleGroupPin: (groupId: string) => void;
  onTogglePlayerPin: (groupId: string, playerId: number) => void;
  onMovePlayer: (fromGroupId: string, playerId: number, toGroupId: string) => void;
  onSwapPlayers: (
    fromGroupId: string,
    playerAId: number,
    toGroupId: string,
    playerBId: number
  ) => void;
  onRecordMatch: (
    groupId: string,
    matchId: string,
    homeScore: number | null,
    awayScore: number | null
  ) => void;
  onSimulateGroupMatches: (groupId: string) => void;
  onGeneratePlayoff: (categoryId: string) => void;
  onBackToCategories: () => void;
}

export function GroupsView({
  categories,
  groups,
  playersById,
  unassignedByCategory,
  selectedCategoryId,
  lang,
  stageLabels,
  onSelectCategory,
  onRefresh,
  onAutoAssign,
  onOpenRules,
  onToggleGroupPin,
  onTogglePlayerPin,
  onMovePlayer,
  onSwapPlayers,
  onRecordMatch,
  onSimulateGroupMatches,
  onGeneratePlayoff,
  onBackToCategories,
}: GroupsViewProps) {
  const [showSchedule, setShowSchedule] = useState(false);
  const [activeAction, setActiveAction] = useState<{
    groupId: string;
    player: GroupPlayerSlot;
    mode: 'move' | 'swap';
  } | null>(null);

  const [dragItem, setDragItem] = useState<{
    groupId: string;
    categoryId: string;
    playerId: number;
    playerName: string;
  } | null>(null);
  const [dragOverGroupId, setDragOverGroupId] = useState<string | null>(null);
  const [dragOverPlayer, setDragOverPlayer] = useState<{
    groupId: string;
    playerId: number;
  } | null>(null);

  const isSk = lang === 'sk';
  const isAllSelected = selectedCategoryId === 'all';

  const resetDragState = () => {
    setDragItem(null);
    setDragOverGroupId(null);
    setDragOverPlayer(null);
  };

  const canDropIntoGroup = (targetGroup: TournamentGroup, targetLocked: boolean): boolean => {
    if (!dragItem) return false;
    if (isAllSelected) return false;
    if (targetLocked) return false;
    if (dragItem.categoryId !== targetGroup.categoryId) return false;
    if (dragItem.groupId === targetGroup.id) return false;
    return true;
  };
  const activeCategory = useMemo(
    () => (isAllSelected ? null : categories.find((c) => c.id === selectedCategoryId) ?? null),
    [categories, isAllSelected, selectedCategoryId]
  );

  const categoryMap = useMemo(() => {
    const m = new Map<string, Category>();
    categories.forEach((c) => m.set(c.id, c));
    return m;
  }, [categories]);

  const visibleGroups = useMemo(() => {
    const list = isAllSelected
      ? groups
      : groups.filter((g) => g.categoryId === selectedCategoryId);
    return [...list].sort((a, b) => {
      if (a.categoryId !== b.categoryId) {
        const ca = categoryMap.get(a.categoryId)?.minAge ?? 0;
        const cb = categoryMap.get(b.categoryId)?.minAge ?? 0;
        return ca - cb;
      }
      return a.index - b.index;
    });
  }, [groups, isAllSelected, selectedCategoryId, categoryMap]);

  const groupsByCategory = useMemo(() => {
    const map = new Map<string, TournamentGroup[]>();
    for (const g of groups) {
      const list = map.get(g.categoryId) ?? [];
      list.push(g);
      map.set(g.categoryId, list);
    }
    return map;
  }, [groups]);

  // Guard checks for active category auto-assign button
  const activeCategoryGroups = activeCategory ? groupsByCategory.get(activeCategory.id) ?? [] : [];
  const activeRecordedMatches = countCategoryRecordedMatches(activeCategoryGroups);
  const isActiveLocked = !!activeCategory?.registrationLocked && activeRecordedMatches > 0;

  // Categories ready for play-off handoff
  const playoffReadyCategories = useMemo(() => {
    const scope = isAllSelected
      ? categories
      : activeCategory
        ? [activeCategory]
        : [];
    return scope.filter((c) => {
      if (!c.rules.playoffEnabled) return false;
      const cg = groupsByCategory.get(c.id) ?? [];
      return areAllCategoryGroupsFinished(cg);
    });
  }, [categories, activeCategory, isAllSelected, groupsByCategory]);

  // Unassigned players for currently viewed scope
  const unassignedEntries = useMemo(() => {
    const entries: Array<{ category: Category; players: Player[] }> = [];
    const scope = isAllSelected ? categories : activeCategory ? [activeCategory] : [];
    for (const c of scope) {
      const ids = unassignedByCategory[c.id] ?? [];
      if (ids.length === 0) continue;
      const list = ids.map((id) => playersById.get(id)).filter((p): p is Player => !!p);
      if (list.length > 0) entries.push({ category: c, players: list });
    }
    return entries;
  }, [categories, activeCategory, isAllSelected, unassignedByCategory, playersById]);

  const getPlayerName = (playerId: number) =>
    playersById.get(playerId)?.name ?? `#${playerId}`;

  return (
    <div className="space-y-6">
      {/* Rally Page Title Band */}
      <div className="space-y-1">
        <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#7c8194]">
          {isSk ? 'ŠTRUKTÚRA ŽREBU' : 'DRAW STRUCTURE'}
        </div>
        <h1 className="font-['Archivo'] text-2xl font-extrabold tracking-[-0.02em] text-white sm:text-[32px]">
          {isSk ? 'Skupiny' : 'Groups'}
        </h1>
        <p className="text-sm text-[#8b90a3]">
          {isSk
            ? 'Presúvaj hráčov ťahaním, pripínaj nasadených a spravuj Bergerov rozpis.'
            : 'Drag players to move or swap, pin top seeds, and manage Berger schedules.'}
        </p>
      </div>

      {/* Top Filter Bar */}
      <section className="rounded-xl border border-[#232634] bg-[#0f1117] p-4 sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 rounded-md border border-[#232634] bg-[#090a0f] px-3 py-2 text-xs">
              <span className="whitespace-nowrap text-[#7c8194]">
                {isSk ? 'Kategória' : 'Category'}
              </span>
              <select
                value={selectedCategoryId}
                onChange={(e) => {
                  setActiveAction(null);
                  onSelectCategory(e.target.value);
                }}
                className="bg-transparent pr-2 font-semibold text-white outline-none"
              >
                <option value="all" className="bg-[#141720] text-white">
                  {isSk ? 'Všetky kategórie' : 'All categories'} ({categories.length})
                </option>
                {categories.map((c) => {
                  const cg = groupsByCategory.get(c.id) ?? [];
                  return (
                    <option key={c.id} value={c.id} className="bg-[#141720] text-white">
                      {c.name} ({cg.length} {isSk ? 'sk.' : 'gr.'})
                    </option>
                  );
                })}
              </select>
            </label>

            {activeCategory && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded border border-[#232634] bg-[#141720] px-2.5 py-1.5 font-medium text-[#e4e4e7]">
                  {stageLabels[activeCategory.stage]}
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded border px-2.5 py-1.5 font-medium ${
                    activeCategory.registrationLocked
                      ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                      : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                  }`}
                >
                  {activeCategory.registrationLocked ? (
                    <>
                      <Lock className="h-3 w-3" />
                      <span>{isSk ? 'Registrácia zamknutá' : 'Locked'}</span>
                    </>
                  ) : (
                    <>
                      <Unlock className="h-3 w-3" />
                      <span>{isSk ? 'Otvorené' : 'Open'}</span>
                    </>
                  )}
                </span>
                <span className="text-[#7c8194]">
                  {formatRulesSummary(activeCategory.rules, lang)}
                </span>
              </div>
            )}
          </div>

          {/* Right Toolbar Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onRefresh(selectedCategoryId)}
              className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-md border border-[#232634] bg-[#141720] px-3 text-xs font-medium text-[#e4e4e7] transition-colors hover:border-[#3f3f46] hover:bg-[#1d1d22]"
            >
              <RefreshCw className="h-3.5 w-3.5 text-[#8b90a3]" />
              <span>{isSk ? 'Obnoviť' : 'Refresh'}</span>
            </button>

            {activeCategory && (
              <button
                type="button"
                onClick={() => onOpenRules(activeCategory.id)}
                className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-md border border-[#232634] bg-[#141720] px-3 text-xs font-medium text-[#e4e4e7] transition-colors hover:border-[#ff6b1a]/60 hover:bg-[#1d1d22]"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 text-[#ff6b1a]" />
                <span>{isSk ? 'Upraviť pravidlá' : 'Edit rules'}</span>
              </button>
            )}

            <button
              type="button"
              disabled={isAllSelected || isActiveLocked}
              title={
                isAllSelected
                  ? isSk
                    ? 'Najprv vyberte konkrétnu kategóriu'
                    : 'Select a specific category first'
                  : isActiveLocked
                    ? isSk
                      ? 'V kategórii sú už zapísané výsledky — automatické prelosovanie je zablokované'
                      : 'Matches are already recorded — auto-regrouping is blocked'
                    : undefined
              }
              onClick={() => activeCategory && onAutoAssign(activeCategory.id)}
              className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-md bg-[#ff6b1a] px-3.5 text-xs font-semibold text-[#090a0f] transition-colors hover:bg-[#ea580c] disabled:opacity-40"
            >
              <Shuffle className="h-3.5 w-3.5" />
              <span>
                {isSk ? 'Automaticky rozdeliť do skupín' : 'Auto-assign groups'}
              </span>
            </button>
          </div>
        </div>

        {/* Sub-bar: Bergerov rozpis toggle + scoped edit hint */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#232634] pt-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowSchedule((v) => !v)}
              className={`inline-flex h-9 items-center gap-2 whitespace-nowrap rounded-md border px-3.5 text-xs font-semibold transition-colors ${
                showSchedule
                  ? 'border-[#ff6b1a] bg-[#ff6b1a]/15 text-[#fdba74]'
                  : 'border-[#232634] bg-[#090a0f] text-[#e4e4e7] hover:border-[#3f3f46]'
              }`}
            >
              <CalendarDays className="h-3.5 w-3.5 text-[#ff6b1a]" />
              <span>{isSk ? 'Bergerov rozpis' : 'Berger Schedule'}</span>
            </button>

            {isAllSelected ? (
              <span className="text-xs text-[#7c8194]">
                {isSk
                  ? 'Zobrazené všetky kategórie — presúvanie a výmena hráčov sú vypnuté kvôli oddeleniu kategórií.'
                  : 'Showing all categories — drag & drop and move/swap are disabled to prevent cross-category moves.'}
              </span>
            ) : (
              <span className="text-xs text-[#7c8194]">
                {isSk
                  ? 'Potiahnite hráča do inej skupiny pre presun, alebo priamo na iného hráča pre výmenu.'
                  : 'Drag a player into another group to move, or onto another player to swap.'}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={onBackToCategories}
            className="text-xs font-medium text-[#8b90a3] transition-colors hover:text-white"
          >
            ← {isSk ? 'Späť na kategórie' : 'Back to categories'}
          </button>
        </div>
      </section>

      {/* Play-off Handoff Banner(s) */}
      {playoffReadyCategories.map((cat) => {
        const cg = groupsByCategory.get(cat.id) ?? [];
        const bracket = buildPlayoffBracket(cat, cg);
        return (
          <section
            key={`po-banner-${cat.id}`}
            className="rounded-lg border border-[#ff6b1a]/50 bg-[#141720] p-5"
          >
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#ff6b1a]/15 text-[#ff6b1a]">
                  <Trophy className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-['Archivo'] text-base font-bold text-white">
                    {cat.name} ·{' '}
                    {cat.playoffGenerated
                      ? isSk
                        ? 'Play-off vygenerované'
                        : 'Play-off generated'
                      : isSk
                        ? 'Všetky skupiny dokončené'
                        : 'All groups finished'}
                  </h3>
                  <p className="mt-0.5 text-xs text-[#8b90a3]">
                    {cat.playoffGenerated
                      ? isSk
                        ? `Postupový pavúk (${bracket.length} dvojíc) je pripravený.`
                        : `Knockout bracket (${bracket.length} matchups) is ready.`
                      : isSk
                        ? `Môžete vygenerovať play-off pavúk pre top ${cat.rules.qualifiersPerGroup} hráčov z každej skupiny.`
                        : `Ready to generate the play-off bracket for the top ${cat.rules.qualifiersPerGroup} per group.`}
                  </p>
                </div>
              </div>

              {!cat.playoffGenerated && (
                <button
                  type="button"
                  onClick={() => onGeneratePlayoff(cat.id)}
                  className="inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-md bg-[#ff6b1a] px-4 text-sm font-semibold text-[#090a0f] transition-colors hover:bg-[#ea580c]"
                >
                  <Trophy className="h-4 w-4" />
                  <span>{isSk ? 'Vygenerovať play-off' : 'Generate Play-off'}</span>
                </button>
              )}
            </div>

            {cat.playoffGenerated && bracket.length > 0 && (
              <div className="mt-4 grid grid-cols-1 gap-2.5 border-t border-[#232634] pt-4 sm:grid-cols-2 lg:grid-cols-4">
                {bracket.map((pair) => (
                  <div
                    key={pair.id}
                    className="rounded-md border border-[#232634] bg-[#090a0f] px-3 py-2.5 text-xs"
                  >
                    <div className="mb-1.5 font-mono text-[10px] font-semibold text-[#ff6b1a]">
                      {pair.seedLabel}
                    </div>
                    <div className="truncate font-medium text-white">{pair.homeName}</div>
                    <div className="my-0.5 text-[10px] text-[#52525b]">vs</div>
                    <div className="truncate font-medium text-white">{pair.awayName}</div>
                  </div>
                ))}
              </div>
            )}
          </section>
        );
      })}

      {/* Remainder / Unassigned Warning Banner (Fixed-size mode) */}
      {unassignedEntries.map(({ category, players }) => (
        <div
          key={`unassigned-${category.id}`}
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-200"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <div>
              <span className="font-semibold text-amber-100">
                {category.name}:{' '}
                {players.length}{' '}
                {isSk
                  ? 'nepriradených hráčov (zvyšok pri pevnej veľkosti skupiny)'
                  : 'unassigned remainder player(s)'}
              </span>
              <div className="mt-0.5 text-amber-200/85">
                {players.map((p) => p.name).join(', ')}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onOpenRules(category.id)}
            className="whitespace-nowrap rounded border border-amber-400/50 px-2.5 py-1 text-[11px] font-semibold text-amber-100 hover:bg-amber-400/20"
          >
            {isSk ? 'Upraviť pravidlá' : 'Edit rules'}
          </button>
        </div>
      ))}

      {/* Groups Grid */}
      {visibleGroups.length === 0 ? (
        <div className="rounded-lg border border-[#232634] bg-[#141720] px-6 py-16 text-center">
          <Users className="mx-auto h-8 w-8 text-[#52525b]" />
          <p className="mt-3 text-sm font-medium text-[#d4d4d8]">
            {isSk
              ? 'Pre túto kategóriu zatiaľ neboli vygenerované žiadne skupiny.'
              : 'No groups have been generated for this category yet.'}
          </p>
          <p className="mt-1 text-xs text-[#7c8194]">
            {isSk
              ? 'Spustite kategóriu alebo použite automatické rozdelenie do skupín.'
              : 'Start the category or click auto-assign to generate groups.'}
          </p>
          {activeCategory && (
            <button
              type="button"
              onClick={() => onAutoAssign(activeCategory.id)}
              className="mt-5 inline-flex items-center gap-1.5 rounded-md bg-[#ff6b1a] px-4 py-2 text-sm font-semibold text-[#090a0f] transition-colors hover:bg-[#ea580c]"
            >
              <Shuffle className="h-4 w-4" />
              <span>
                {isSk ? 'Automaticky rozdeliť do skupín' : 'Auto-assign groups'}
              </span>
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {visibleGroups.map((group) => {
            const cat = categoryMap.get(group.categoryId);
            if (!cat) return null;

            const hasMatches = hasGroupStartedMatches(group);
            const groupLocked = group.isLocked || hasMatches;
            const sizeMismatch = group.players.length !== group.targetSize;
            const completedMatches = group.matches.filter((m) => m.status === 'completed').length;
            const sameCatOtherGroups = (groupsByCategory.get(cat.id) ?? []).filter(
              (other) => other.id !== group.id && !other.isLocked && !hasGroupStartedMatches(other)
            );
            const standings = computeGroupStandings(group);
            const standingMap = new Map(standings.map((s, idx) => [s.playerId, { ...s, rank: idx + 1 }]));

            const isValidDropGroup = canDropIntoGroup(group, groupLocked);
            const isOverThisGroup = isValidDropGroup && dragOverGroupId === group.id;

            return (
              <article
                key={group.id}
                onDragOver={(e) => {
                  if (!isValidDropGroup) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (dragOverGroupId !== group.id) setDragOverGroupId(group.id);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    if (dragOverGroupId === group.id) setDragOverGroupId(null);
                    if (dragOverPlayer?.groupId === group.id) setDragOverPlayer(null);
                  }
                }}
                onDrop={(e) => {
                  if (!isValidDropGroup || !dragItem) return;
                  e.preventDefault();
                  onMovePlayer(dragItem.groupId, dragItem.playerId, group.id);
                  setActiveAction(null);
                  resetDragState();
                }}
                className={`relative flex flex-col rounded-lg border bg-[#0f1117] transition-all duration-150 ${
                  isOverThisGroup
                    ? 'border-dashed border-[#ff6b1a] bg-[#ff6b1a]/[0.05] ring-1 ring-[#ff6b1a]/50'
                    : isValidDropGroup
                      ? 'border-[#3f3f46] border-dashed'
                      : groupLocked
                        ? 'border-amber-500/35'
                        : group.isPinned
                          ? 'border-[#ff6b1a]/45'
                          : 'border-[#232634]'
                }`}
              >
                {isOverThisGroup && !dragOverPlayer && (
                  <div className="pointer-events-none absolute inset-x-4 bottom-2 z-10 flex items-center justify-center rounded-md border border-[#ff6b1a]/60 bg-[#090a0f]/95 px-3 py-1.5 text-xs font-semibold text-[#fdba74] shadow-lg">
                    <MoveRight className="mr-1.5 h-3.5 w-3.5 text-[#ff6b1a]" />
                    <span>
                      {isSk
                        ? `Pustiť pre presun „${dragItem?.playerName}“ do ${group.name}`
                        : `Drop to move "${dragItem?.playerName}" into ${group.name}`}
                    </span>
                  </div>
                )}
                {/* Group Card Header (matching screenshot style) */}
                <div className="flex items-start justify-between gap-4 px-5 py-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium text-[#7c8194]">
                      <span
                        className="inline-flex items-center gap-1.5 font-semibold"
                        style={{ color: isAllSelected ? cat.color : '#8b90a3' }}
                      >
                        {isAllSelected && (
                          <span
                            className="inline-block h-1.5 w-1.5 rounded-full"
                            style={{ backgroundColor: cat.color }}
                          />
                        )}
                        {cat.name}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="uppercase tracking-wide">{stageLabels[cat.stage]}</span>
                      {groupLocked && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 text-amber-400">
                            <Lock className="h-3 w-3" />
                            {isSk ? 'Zamknutá' : 'Locked'}
                          </span>
                        </>
                      )}
                    </div>

                    <div className="mt-1 flex items-center gap-3">
                      <h3 className="font-['Archivo'] text-lg font-bold text-white">
                        {group.name}
                      </h3>
                      <span className="font-mono text-sm font-bold tabular-nums text-white">
                        {group.players.length}
                        <span className="text-[#52525b]"> / {group.targetSize}</span>
                      </span>
                      {sizeMismatch && (
                        <span
                          title={
                            isSk
                              ? `Aktuálna veľkosť (${group.players.length}) sa líši od cieľovej (${group.targetSize})`
                              : `Actual size (${group.players.length}) differs from target (${group.targetSize})`
                          }
                          className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-300"
                        >
                          <AlertTriangle className="h-3 w-3" />
                          {group.players.length < group.targetSize
                            ? isSk
                              ? 'Neúplná'
                              : 'Under'
                            : isSk
                              ? 'Nad limit'
                              : 'Over'}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Pin Group Toggle */}
                  <button
                    type="button"
                    disabled={groupLocked}
                    onClick={() => onToggleGroupPin(group.id)}
                    className={`flex shrink-0 flex-col items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors disabled:opacity-40 ${
                      group.isPinned
                        ? 'bg-[#ff6b1a]/15 text-[#fdba74]'
                        : 'text-[#8b90a3] hover:bg-[#1a1a1f] hover:text-white'
                    }`}
                  >
                    <Pin className={`h-4 w-4 ${group.isPinned ? 'fill-current text-[#ff6b1a]' : ''}`} />
                    <span className="whitespace-nowrap">
                      {group.isPinned
                        ? isSk
                          ? 'Odopnúť skupinu'
                          : 'Unpin group'
                        : isSk
                          ? 'Pripnúť skupinu'
                          : 'Pin group'}
                    </span>
                  </button>
                </div>

                {/* Player Rows */}
                <div className="divide-y divide-[#1c202c] border-t border-[#232634]">
                  {group.players.map((slot, idx) => {
                    const isMenuOpen =
                      activeAction?.groupId === group.id &&
                      activeAction.player.playerId === slot.playerId;
                    const st = standingMap.get(slot.playerId);
                    const canDrag = !isAllSelected && !groupLocked && sameCatOtherGroups.length > 0;
                    const isDraggingThis =
                      dragItem?.groupId === group.id && dragItem.playerId === slot.playerId;
                    const isSwapTarget =
                      isValidDropGroup &&
                      dragOverPlayer?.groupId === group.id &&
                      dragOverPlayer.playerId === slot.playerId;

                    return (
                      <div
                        key={slot.playerId}
                        draggable={canDrag}
                        onDragStart={(e) => {
                          if (!canDrag) {
                            e.preventDefault();
                            return;
                          }
                          setActiveAction(null);
                          setDragItem({
                            groupId: group.id,
                            categoryId: group.categoryId,
                            playerId: slot.playerId,
                            playerName: slot.name,
                          });
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData('text/plain', String(slot.playerId));
                        }}
                        onDragEnd={resetDragState}
                        onDragOver={(e) => {
                          if (!isValidDropGroup) return;
                          e.preventDefault();
                          e.stopPropagation();
                          e.dataTransfer.dropEffect = 'move';
                          if (dragOverGroupId !== group.id) setDragOverGroupId(group.id);
                          if (
                            dragOverPlayer?.groupId !== group.id ||
                            dragOverPlayer.playerId !== slot.playerId
                          ) {
                            setDragOverPlayer({ groupId: group.id, playerId: slot.playerId });
                          }
                        }}
                        onDragLeave={() => {
                          if (
                            dragOverPlayer?.groupId === group.id &&
                            dragOverPlayer.playerId === slot.playerId
                          ) {
                            setDragOverPlayer(null);
                          }
                        }}
                        onDrop={(e) => {
                          if (!isValidDropGroup || !dragItem) return;
                          e.preventDefault();
                          e.stopPropagation();
                          onSwapPlayers(
                            dragItem.groupId,
                            dragItem.playerId,
                            group.id,
                            slot.playerId
                          );
                          setActiveAction(null);
                          resetDragState();
                        }}
                        className={`group/row px-5 py-2.5 transition-colors ${
                          canDrag ? 'cursor-grab active:cursor-grabbing' : ''
                        } ${
                          isDraggingThis
                            ? 'bg-[#ff6b1a]/10 opacity-45'
                            : isSwapTarget
                              ? 'bg-[#ff6b1a]/15 ring-1 ring-inset ring-[#ff6b1a]/70'
                              : canDrag
                                ? 'hover:bg-[#141720]'
                                : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-3">
                            <GripVertical
                              className={`h-4 w-4 shrink-0 transition-colors ${
                                canDrag
                                  ? 'text-[#52525b] group-hover/row:text-[#ff6b1a]'
                                  : 'text-[#232634]'
                              }`}
                            />
                            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[#232634] bg-[#141720] font-mono text-xs font-semibold tabular-nums text-[#d4d4d8]">
                              {String(idx + 1).padStart(2, '0')}
                            </span>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="truncate text-sm font-semibold text-white">
                                  {slot.name}
                                </span>
                                {slot.seed !== undefined && (() => {
                                  const catGroupCount = (groupsByCategory.get(cat.id) ?? []).length;
                                  const isTopSeed = slot.seed <= catGroupCount;
                                  return (
                                    <span
                                      title={
                                        isTopSeed
                                          ? isSk
                                            ? `Nasadenie #${slot.seed} (hlava skupiny)`
                                            : `Seed #${slot.seed} (group head)`
                                          : isSk
                                            ? `Nasadenie #${slot.seed}`
                                            : `Seed #${slot.seed}`
                                      }
                                      className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums leading-none ${
                                        isTopSeed
                                          ? 'border-[#ff6b1a]/50 bg-[#ff6b1a]/15 text-[#fdba74]'
                                          : 'border-[#232634] bg-[#090a0f] text-[#7c8194]'
                                      }`}
                                    >
                                      {isSk ? `Nas. #${slot.seed}` : `Seed #${slot.seed}`}
                                    </span>
                                  );
                                })()}
                                {showSchedule && st && st.played > 0 && (
                                  <span className="font-mono text-[10px] tabular-nums text-[#8b90a3]">
                                    {st.wins}-{st.losses}
                                  </span>
                                )}
                                {isSwapTarget && (
                                  <span className="inline-flex items-center gap-1 rounded bg-[#ff6b1a] px-1.5 py-0.5 text-[10px] font-bold text-[#090a0f]">
                                    <ArrowLeftRight className="h-2.5 w-2.5" />
                                    {isSk ? 'Vymeniť' : 'Swap'}
                                  </span>
                                )}
                              </div>
                              {(slot.pinned || slot.preAssigned) && (
                                <div className="text-[11px] text-[#7c8194]">
                                  {slot.pinned
                                    ? isSk
                                      ? 'pripnutý'
                                      : 'pinned'
                                    : isSk
                                      ? 'vopred zaradený'
                                      : 'pre-assigned'}
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            {/* Scoped Move / Swap buttons */}
                            <button
                              type="button"
                              disabled={isAllSelected || groupLocked || sameCatOtherGroups.length === 0}
                              title={
                                isAllSelected
                                  ? isSk
                                    ? 'Pre presun vyberte konkrétnu kategóriu'
                                    : 'Filter to a single category to move'
                                  : isSk
                                    ? 'Presunúť do inej skupiny'
                                    : 'Move to another group'
                              }
                              onClick={() =>
                                setActiveAction(
                                  isMenuOpen && activeAction?.mode === 'move'
                                    ? null
                                    : { groupId: group.id, player: slot, mode: 'move' }
                                )
                              }
                              className="inline-flex h-7 items-center gap-1 rounded px-2 text-[11px] font-medium text-[#8b90a3] transition-colors hover:bg-[#1d1d22] hover:text-white disabled:opacity-30"
                            >
                              <MoveRight className="h-3.5 w-3.5" />
                              <span className="hidden sm:inline">
                                {isSk ? 'Presunúť' : 'Move'}
                              </span>
                            </button>

                            <button
                              type="button"
                              disabled={isAllSelected || groupLocked || sameCatOtherGroups.length === 0}
                              title={
                                isAllSelected
                                  ? isSk
                                    ? 'Pre výmenu vyberte konkrétnu kategóriu'
                                    : 'Filter to a single category to swap'
                                  : isSk
                                    ? 'Vymeniť s hráčom v inej skupine'
                                    : 'Swap with another group player'
                              }
                              onClick={() =>
                                setActiveAction(
                                  isMenuOpen && activeAction?.mode === 'swap'
                                    ? null
                                    : { groupId: group.id, player: slot, mode: 'swap' }
                                )
                              }
                              className="inline-flex h-7 items-center gap-1 rounded px-2 text-[11px] font-medium text-[#8b90a3] transition-colors hover:bg-[#1d1d22] hover:text-white disabled:opacity-30"
                            >
                              <ArrowLeftRight className="h-3.5 w-3.5" />
                              <span className="hidden sm:inline">
                                {isSk ? 'Vymeniť' : 'Swap'}
                              </span>
                            </button>

                            {/* Player Pin Toggle */}
                            <button
                              type="button"
                              disabled={groupLocked}
                              onClick={() => onTogglePlayerPin(group.id, slot.playerId)}
                              className={`flex flex-col items-center rounded px-2 py-1 text-[10px] font-medium transition-colors disabled:opacity-40 ${
                                slot.pinned
                                  ? 'text-[#ff6b1a] hover:bg-[#ff6b1a]/10'
                                  : 'text-[#8b90a3] hover:bg-[#1d1d22] hover:text-white'
                              }`}
                            >
                              <Pin className={`h-3.5 w-3.5 ${slot.pinned ? 'fill-current' : ''}`} />
                              <span>
                                {slot.pinned
                                  ? isSk
                                    ? 'Odopnúť'
                                    : 'Unpin'
                                  : isSk
                                    ? 'Pripnúť'
                                    : 'Pin'}
                              </span>
                            </button>
                          </div>
                        </div>

                        {/* Inline Move / Swap Picker (strictly same category) */}
                        {isMenuOpen && activeAction && (
                          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 rounded-md border border-[#232634] bg-[#090a0f] p-2.5 text-xs">
                            <span className="mr-1 text-[#8b90a3]">
                              {activeAction.mode === 'move'
                                ? isSk
                                  ? 'Presunúť do:'
                                  : 'Move to:'
                                : isSk
                                  ? 'Vymeniť za:'
                                  : 'Swap with:'}
                            </span>

                            {activeAction.mode === 'move'
                              ? sameCatOtherGroups.map((dest) => (
                                  <button
                                    key={dest.id}
                                    type="button"
                                    onClick={() => {
                                      onMovePlayer(group.id, slot.playerId, dest.id);
                                      setActiveAction(null);
                                    }}
                                    className="rounded border border-[#232634] bg-[#141720] px-2.5 py-1 font-medium text-white hover:border-[#ff6b1a] hover:text-[#fdba74]"
                                  >
                                    {dest.name} ({dest.players.length})
                                  </button>
                                ))
                              : sameCatOtherGroups.flatMap((dest) =>
                                  dest.players.map((targetPlayer) => (
                                    <button
                                      key={`${dest.id}-${targetPlayer.playerId}`}
                                      type="button"
                                      onClick={() => {
                                        onSwapPlayers(
                                          group.id,
                                          slot.playerId,
                                          dest.id,
                                          targetPlayer.playerId
                                        );
                                        setActiveAction(null);
                                      }}
                                      className="rounded border border-[#232634] bg-[#141720] px-2.5 py-1 text-[11px] font-medium text-white hover:border-[#ff6b1a] hover:text-[#fdba74]"
                                    >
                                      {dest.name}: {targetPlayer.name}
                                    </button>
                                  ))
                                )}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {group.players.length === 0 && (
                    <div
                      className={`px-5 py-6 text-center text-xs ${
                        isOverThisGroup ? 'font-semibold text-[#fdba74]' : 'text-[#7c8194]'
                      }`}
                    >
                      {isOverThisGroup
                        ? isSk
                          ? `Pustiť pre presun do ${group.name}`
                          : `Drop to move into ${group.name}`
                        : isSk
                          ? 'Prázdna skupina'
                          : 'Empty group'}
                    </div>
                  )}
                </div>

                {/* Bergerov Rozpis Matches Drawer / Inline Table */}
                {showSchedule && group.matches.length > 0 && (
                  <div className="border-t border-[#232634] bg-[#090a0f]/80 px-5 py-3.5">
                    <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-[#8b90a3]">
                        {isSk ? 'Bergerov rozpis' : 'Berger schedule'} · {completedMatches}/
                        {group.matches.length}
                      </span>
                      {completedMatches < group.matches.length && (
                        <button
                          type="button"
                          onClick={() => onSimulateGroupMatches(group.id)}
                          className="inline-flex items-center gap-1 rounded border border-[#232634] bg-[#141720] px-2.5 py-1 text-[11px] font-medium text-[#fdba74] hover:border-[#ff6b1a]"
                        >
                          <Check className="h-3 w-3" />
                          <span>{isSk ? 'Doplniť výsledky' : 'Complete matches'}</span>
                        </button>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      {group.matches.map((m) => (
                        <div
                          key={m.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#1c202c] bg-[#0f1117] px-2.5 py-1.5 text-xs"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="font-mono text-[10px] text-[#52525b]">
                              K{m.round}
                            </span>
                            <span className="truncate font-medium text-[#e4e4e7]">
                              {getPlayerName(m.homeId)}
                            </span>
                            <span className="text-[#52525b]">–</span>
                            <span className="truncate font-medium text-[#e4e4e7]">
                              {getPlayerName(m.awayId)}
                            </span>
                          </div>

                          <div className="flex shrink-0 items-center gap-1 font-mono text-[11px]">
                            {m.status === 'completed' ? (
                              <>
                                <span className="rounded bg-[#ff6b1a]/15 px-2 py-0.5 font-bold text-[#fdba74]">
                                  {m.homeScore}:{m.awayScore}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => onRecordMatch(group.id, m.id, null, null)}
                                  className="px-1 text-[10px] text-[#7c8194] hover:text-white"
                                >
                                  ×
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => onRecordMatch(group.id, m.id, 2, 0)}
                                  className="rounded border border-[#232634] bg-[#090a0f] px-1.5 py-0.5 text-[10px] text-[#8b90a3] hover:border-[#ff6b1a] hover:text-white"
                                >
                                  2:0
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onRecordMatch(group.id, m.id, 2, 1)}
                                  className="rounded border border-[#232634] bg-[#090a0f] px-1.5 py-0.5 text-[10px] text-[#8b90a3] hover:border-[#ff6b1a] hover:text-white"
                                >
                                  2:1
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onRecordMatch(group.id, m.id, 0, 2)}
                                  className="rounded border border-[#232634] bg-[#090a0f] px-1.5 py-0.5 text-[10px] text-[#8b90a3] hover:border-[#ff6b1a] hover:text-white"
                                >
                                  0:2
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
