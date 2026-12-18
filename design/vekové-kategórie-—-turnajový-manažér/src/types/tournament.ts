/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type Lang = 'sk' | 'en';
export type Gender = 'M' | 'F';
export type CategoryGender = 'all' | 'M' | 'F';
export type GenderFilter = 'all' | 'mixed' | 'M' | 'F';
export type BoundaryMode = 'linked' | 'free';
export type CategoryStage = 'registration' | 'started' | 'groups' | 'playoff' | 'done';

export type GroupSizingMode = 'auto' | 'fixed_count' | 'fixed_size';
export type BracketFormat = 'single_elim' | 'double_elim' | 'top_4';

export type PlayerStatus = 'active' | 'pending' | 'withdrawn';
export type PlayerSource = 'admin' | 'online' | 'import';

export interface Player {
  id: number;
  name: string;
  age: number;
  gender: Gender;
  status?: PlayerStatus;
  source?: PlayerSource;
  manualCategoryId?: string | null;
}

export interface CategoryRules {
  playoffEnabled: boolean;
  qualifiersPerGroup: number;
  bracketFormat: BracketFormat;
  sizingMode: GroupSizingMode;
  targetGroupSize: number;
  minGroupSize: number;
  maxGroupSize: number;
  fixedGroupCount: number;
  fixedGroupSize: number;
}

export interface Category {
  id: string;
  name: string;
  minAge: number;
  maxAge: number;
  gender: CategoryGender;
  color: string;
  stage: CategoryStage;
  rules: CategoryRules;
  registrationLocked: boolean;
  lockedAt: string | null;
  snapshotPlayerIds: number[] | null;
  seedOrder?: number[];
  playoffGenerated: boolean;
}

export interface GroupPlayerSlot {
  playerId: number;
  name: string;
  age: number;
  gender: Gender;
  pinned: boolean;
  preAssigned: boolean;
  seed?: number;
}

export interface BergerMatch {
  id: string;
  groupId: string;
  round: number;
  homeId: number;
  awayId: number;
  homeScore: number | null;
  awayScore: number | null;
  status: 'scheduled' | 'completed';
}

export interface TournamentGroup {
  id: string;
  categoryId: string;
  name: string;
  index: number;
  targetSize: number;
  players: GroupPlayerSlot[];
  isPinned: boolean;
  isLocked: boolean;
  matches: BergerMatch[];
}

export interface PlayoffPairing {
  id: string;
  seedLabel: string;
  homeName: string;
  awayName: string;
  round: number;
}

export interface GroupPlanPreview {
  groupSizes: number[];
  groupCount: number;
  remainderPlayers: number;
  totalMatches: number;
  qualifiersCount: number;
  hasUnevenGroups: boolean;
  warnings: string[];
}

export interface RuleValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export interface GroupGenerationResult {
  groups: TournamentGroup[];
  unassignedPlayerIds: number[];
  warnings: string[];
}

// ---------------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------------

export function createDefaultRules(overrides?: Partial<CategoryRules>): CategoryRules {
  return {
    playoffEnabled: true,
    qualifiersPerGroup: 2,
    bracketFormat: 'single_elim',
    sizingMode: 'auto',
    targetGroupSize: 4,
    minGroupSize: 3,
    maxGroupSize: 5,
    fixedGroupCount: 4,
    fixedGroupSize: 4,
    ...overrides,
  };
}

export function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export function groupLetter(idx: number): string {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  if (idx < letters.length) return letters[idx];
  return `${Math.floor(idx / letters.length)}${letters[idx % letters.length]}`;
}

export function formatRulesSummary(rules: CategoryRules, lang: Lang): string {
  const sizePart =
    rules.sizingMode === 'auto'
      ? lang === 'sk'
        ? `Auto · cieľ ${rules.targetGroupSize} (${rules.minGroupSize}–${rules.maxGroupSize})`
        : `Auto · target ${rules.targetGroupSize} (${rules.minGroupSize}–${rules.maxGroupSize})`
      : rules.sizingMode === 'fixed_count'
        ? lang === 'sk'
          ? `${rules.fixedGroupCount} skupín`
          : `${rules.fixedGroupCount} groups`
        : lang === 'sk'
          ? `Pevne ${rules.fixedGroupSize} / skupina`
          : `Fixed ${rules.fixedGroupSize} / group`;

  const playoffPart = rules.playoffEnabled
    ? lang === 'sk'
      ? `Play-off (top ${rules.qualifiersPerGroup})`
      : `Play-off (top ${rules.qualifiersPerGroup})`
    : lang === 'sk'
      ? 'Bez play-off'
      : 'No play-off';

  return `${sizePart} · ${playoffPart}`;
}

export function formatFormatLine(rules: CategoryRules, lang: Lang): string {
  if (lang === 'en') {
    return rules.playoffEnabled
      ? 'Groups · Berger round-robin · Play-off'
      : 'Groups · Berger round-robin';
  }
  return rules.playoffEnabled
    ? 'Skupiny · Bergerov rozpis · Play-off'
    : 'Skupiny · Bergerov rozpis';
}

// ---------------------------------------------------------------------------
// Validation & Transition Guards
// ---------------------------------------------------------------------------

export function validateCategoryRules(
  rules: CategoryRules,
  playerCount: number,
  lang: Lang
): RuleValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (rules.sizingMode === 'auto') {
    if (rules.minGroupSize < 2) {
      errors.push(
        lang === 'sk'
          ? 'Minimálna veľkosť skupiny musí byť aspoň 2 hráči.'
          : 'Minimum group size must be at least 2 players.'
      );
    }
    if (rules.maxGroupSize < rules.minGroupSize) {
      errors.push(
        lang === 'sk'
          ? 'Maximálna veľkosť skupiny nemôže byť menšia ako minimálna.'
          : 'Maximum group size cannot be lower than minimum.'
      );
    }
    if (rules.targetGroupSize < rules.minGroupSize || rules.targetGroupSize > rules.maxGroupSize) {
      errors.push(
        lang === 'sk'
          ? 'Cieľová veľkosť musí ležať medzi minimom a maximom.'
          : 'Target group size must be within min and max bounds.'
      );
    }
  } else if (rules.sizingMode === 'fixed_count') {
    if (rules.fixedGroupCount < 1) {
      errors.push(
        lang === 'sk' ? 'Počet skupín musí byť aspoň 1.' : 'Group count must be at least 1.'
      );
    }
    if (playerCount > 0 && rules.fixedGroupCount > Math.floor(playerCount / 2)) {
      warnings.push(
        lang === 'sk'
          ? 'Niektoré skupiny budú mať menej ako 2 hráčov (príliš veľa skupín).'
          : 'Some groups will have fewer than 2 players (too many groups).'
      );
    }
  } else if (rules.sizingMode === 'fixed_size') {
    if (rules.fixedGroupSize < 2) {
      errors.push(
        lang === 'sk'
          ? 'Pevná veľkosť skupiny musí byť aspoň 2 hráči.'
          : 'Fixed group size must be at least 2 players.'
      );
    }
    if (playerCount > 0 && playerCount < rules.fixedGroupSize) {
      warnings.push(
        lang === 'sk'
          ? 'Počet hráčov nestačí ani na jednu plnú skupinu.'
          : 'Not enough players to form a single full group.'
      );
    } else if (playerCount > 0 && playerCount % rules.fixedGroupSize !== 0) {
      const rem = playerCount % rules.fixedGroupSize;
      warnings.push(
        lang === 'sk'
          ? `${rem} ${rem === 1 ? 'hráč zostane' : rem <= 4 ? 'hráči zostanú' : 'hráčov zostane'} mimo skupín (zvyšok).`
          : `${rem} remainder player${rem === 1 ? '' : 's'} will stay unassigned.`
      );
    }
  }

  if (rules.playoffEnabled && rules.qualifiersPerGroup < 1) {
    errors.push(
      lang === 'sk'
        ? 'Počet postupujúcich zo skupiny musí byť aspoň 1.'
        : 'Qualifiers per group must be at least 1.'
    );
  }

  return { valid: errors.length === 0, errors, warnings };
}

export function countCategoryRecordedMatches(groups: TournamentGroup[]): number {
  let count = 0;
  for (const g of groups) {
    for (const m of g.matches) {
      if (m.status === 'completed') count++;
    }
  }
  return count;
}

export function hasGroupStartedMatches(group: TournamentGroup): boolean {
  return group.matches.some((m) => m.status === 'completed');
}

export function areAllCategoryGroupsFinished(groups: TournamentGroup[]): boolean {
  if (groups.length === 0) return false;
  let totalMatches = 0;
  for (const g of groups) {
    totalMatches += g.matches.length;
    if (g.matches.some((m) => m.status !== 'completed')) return false;
  }
  return totalMatches > 0;
}

export function canReopenRegistration(
  cat: Category,
  catGroups: TournamentGroup[],
  lang: Lang
): { allowed: boolean; needsOverride: boolean; reason: string | null } {
  if (!cat.registrationLocked && cat.stage === 'registration') {
    return { allowed: true, needsOverride: false, reason: null };
  }
  const completedCount = countCategoryRecordedMatches(catGroups);
  if (completedCount > 0) {
    return {
      allowed: false,
      needsOverride: true,
      reason:
        lang === 'sk'
          ? `V kategórii sú už zapísané výsledky (${completedCount}). Odomknutie vyžaduje správcovské potvrdenie a reset skupín.`
          : `${completedCount} recorded match(es) exist. Reopening requires admin override and resets brackets/groups.`,
    };
  }
  if (cat.stage === 'playoff' || cat.stage === 'done') {
    return {
      allowed: false,
      needsOverride: true,
      reason:
        lang === 'sk'
          ? 'Kategória už vstúpila do fázy Play-off / Dokončená. Odomknutie resetuje rozpis.'
          : 'Category is already in Play-off / Completed. Reopening will reset brackets.',
    };
  }
  return { allowed: true, needsOverride: false, reason: null };
}

// ---------------------------------------------------------------------------
// Group Sizing Math & Preview
// ---------------------------------------------------------------------------

export function computeGroupPlan(
  rules: CategoryRules,
  playerCount: number,
  lang: Lang
): GroupPlanPreview {
  const warnings: string[] = [];
  if (playerCount <= 0) {
    return {
      groupSizes: [],
      groupCount: 0,
      remainderPlayers: 0,
      totalMatches: 0,
      qualifiersCount: 0,
      hasUnevenGroups: false,
      warnings: [
        lang === 'sk'
          ? 'Žiadni hráči v kategórii — skupiny nie je možné zostaviť.'
          : 'No players in this category — cannot form groups.',
      ],
    };
  }

  let groupSizes: number[] = [];
  let remainderPlayers = 0;

  if (rules.sizingMode === 'auto') {
    const target = Math.max(2, rules.targetGroupSize);
    const minS = Math.max(2, rules.minGroupSize);
    const maxS = Math.max(minS, rules.maxGroupSize);

    if (playerCount <= maxS) {
      groupSizes = [playerCount];
    } else {
      let groupCount = Math.max(1, Math.round(playerCount / target));
      // Ensure bounds respected where possible
      while (Math.ceil(playerCount / groupCount) > maxS) groupCount++;
      while (groupCount > 1 && Math.floor(playerCount / groupCount) < minS) groupCount--;

      const base = Math.floor(playerCount / groupCount);
      const rem = playerCount % groupCount;
      groupSizes = Array.from({ length: groupCount }, (_, i) => (i < rem ? base + 1 : base));
    }
  } else if (rules.sizingMode === 'fixed_count') {
    const count = Math.max(1, rules.fixedGroupCount);
    const base = Math.floor(playerCount / count);
    const rem = playerCount % count;
    groupSizes = Array.from({ length: count }, (_, i) => (i < rem ? base + 1 : base));
    if (rem > 0) {
      warnings.push(
        lang === 'sk'
          ? `Nerovnomerné skupiny: ${groupSizes.join(', ')} hráčov.`
          : `Uneven groups: ${groupSizes.join(', ')} players.`
      );
    }
    if (groupSizes.some((s) => s < 2)) {
      warnings.push(
        lang === 'sk'
          ? 'Niektorá skupina má menej ako 2 hráčov.'
          : 'At least one group has fewer than 2 players.'
      );
    }
  } else {
    // fixed_size
    const size = Math.max(2, rules.fixedGroupSize);
    const fullCount = Math.floor(playerCount / size);
    remainderPlayers = playerCount % size;
    groupSizes = Array.from({ length: fullCount }, () => size);
    if (remainderPlayers > 0) {
      warnings.push(
        lang === 'sk'
          ? `Zvyšok: ${remainderPlayers} ${remainderPlayers === 1 ? 'hráč' : remainderPlayers <= 4 ? 'hráči' : 'hráčov'} bez priradenia do plnej skupiny.`
          : `Remainder: ${remainderPlayers} player${remainderPlayers === 1 ? '' : 's'} unassigned (cannot fill a group of ${size}).`
      );
    }
  }

  const totalMatches = groupSizes.reduce((acc, s) => acc + (s >= 2 ? (s * (s - 1)) / 2 : 0), 0);
  const minSz = groupSizes.length > 0 ? Math.min(...groupSizes) : 0;
  const maxSz = groupSizes.length > 0 ? Math.max(...groupSizes) : 0;
  const hasUnevenGroups = maxSz - minSz > 0;

  let qualifiersCount = 0;
  if (rules.playoffEnabled && groupSizes.length > 0) {
    qualifiersCount = groupSizes.reduce((acc, s) => acc + Math.min(s, rules.qualifiersPerGroup), 0);
    if (rules.bracketFormat === 'top_4') {
      qualifiersCount = Math.min(qualifiersCount, 4);
    }
  }

  return {
    groupSizes,
    groupCount: groupSizes.length,
    remainderPlayers,
    totalMatches,
    qualifiersCount,
    hasUnevenGroups,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// Berger Round-Robin Schedule Generator
// ---------------------------------------------------------------------------

export function generateBergerSchedule(
  players: GroupPlayerSlot[],
  groupId: string,
  existingMatches?: BergerMatch[]
): BergerMatch[] {
  if (players.length < 2) return [];

  // Preserve recorded scores when regenerating matches for identical pairs
  const prevLookup = new Map<string, BergerMatch>();
  if (existingMatches) {
    for (const m of existingMatches) {
      const k1 = `${m.homeId}-${m.awayId}`;
      const k2 = `${m.awayId}-${m.homeId}`;
      prevLookup.set(k1, m);
      prevLookup.set(k2, m);
    }
  }

  const ids: Array<number | null> = players.map((p) => p.playerId);
  if (ids.length % 2 === 1) ids.push(null); // bye placeholder

  const n = ids.length;
  const rounds = n - 1;
  const half = n / 2;
  const matches: BergerMatch[] = [];

  const rotation = [...ids];
  for (let r = 0; r < rounds; r++) {
    for (let i = 0; i < half; i++) {
      const a = rotation[i];
      const b = rotation[n - 1 - i];
      if (a === null || b === null) continue;

      const homeId = r % 2 === 1 && i === 0 ? b : a;
      const awayId = r % 2 === 1 && i === 0 ? a : b;
      const existing = prevLookup.get(`${homeId}-${awayId}`);

      matches.push({
        id: `m-${groupId}-${homeId}-${awayId}`,
        groupId,
        round: r + 1,
        homeId,
        awayId,
        homeScore: existing?.homeScore ?? null,
        awayScore: existing?.awayScore ?? null,
        status: existing?.status ?? 'scheduled',
      });
    }
    // Circle-method rotation keeping index 0 fixed
    const last = rotation.pop()!;
    rotation.splice(1, 0, last);
  }

  return matches;
}

// ---------------------------------------------------------------------------
// Deterministic Seeded Group Generator (respects pins & pre-assignments)
// ---------------------------------------------------------------------------

export interface SeedPreviewRow {
  player: Player;
  seed: number | null;
  groupIndex: number | null;
  groupLetter: string | null;
  isTopSeed: boolean;
}

function simpleRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s += 0x6d2b79f5;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function orderPlayersBySeed(players: Player[], seedOrder?: number[]): Player[] {
  if (!seedOrder || seedOrder.length === 0) return [...players];
  const byId = new Map<number, Player>();
  for (const p of players) byId.set(p.id, p);

  const ordered: Player[] = [];
  const used = new Set<number>();
  for (const id of seedOrder) {
    const p = byId.get(id);
    if (p && !used.has(id)) {
      ordered.push(p);
      used.add(id);
    }
  }
  for (const p of players) {
    if (!used.has(p.id)) ordered.push(p);
  }
  return ordered;
}

export function computeSnakeGroupIndex(rankIndex: number, groupCount: number): number {
  if (groupCount <= 1) return 0;
  const round = Math.floor(rankIndex / groupCount);
  const pos = rankIndex % groupCount;
  return round % 2 === 0 ? pos : groupCount - 1 - pos;
}

export function buildSeedPreviewRows(
  players: Player[],
  plan: GroupPlanPreview,
  rules: CategoryRules,
  seedOrder?: number[]
): SeedPreviewRow[] {
  const activeById = new Map<number, Player>();
  for (const p of players) activeById.set(p.id, p);

  const explicitIds = (seedOrder ?? []).filter((id, i, arr) => activeById.has(id) && arr.indexOf(id) === i);
  const explicitSet = new Set(explicitIds);
  const gCount = plan.groupCount;
  const counts = Array.from({ length: gCount }, () => 0);

  const seededRows: SeedPreviewRow[] = explicitIds.map((playerId, idx) => {
    const player = activeById.get(playerId)!;
    const seed = idx + 1;
    if (gCount <= 0) {
      return {
        player,
        seed,
        groupIndex: null,
        groupLetter: null,
        isTopSeed: false,
      };
    }

    const preferred = computeSnakeGroupIndex(idx, gCount);
    let chosenIdx: number | null = preferred;
    if (rules.sizingMode === 'fixed_size') {
      const cap = rules.fixedGroupSize;
      if (counts[preferred] >= cap) {
        const fallback = counts.findIndex((c) => c < cap);
        chosenIdx = fallback >= 0 ? fallback : null;
      }
    }

    if (chosenIdx !== null) {
      counts[chosenIdx] += 1;
    }

    return {
      player,
      seed,
      groupIndex: chosenIdx,
      groupLetter: chosenIdx !== null ? groupLetter(chosenIdx) : null,
      isTopSeed: seed <= gCount && chosenIdx !== null,
    };
  });

  const unseededRows: SeedPreviewRow[] = players
    .filter((p) => !explicitSet.has(p.id))
    .map((player) => ({
      player,
      seed: null,
      groupIndex: null,
      groupLetter: null,
      isTopSeed: false,
    }));

  return [...seededRows, ...unseededRows];
}

export function buildGroupsForCategory(
  category: Category,
  activePlayers: Player[],
  existingGroups: TournamentGroup[],
  seed: number,
  lang: Lang
): GroupGenerationResult {
  const warnings: string[] = [];
  const plan = computeGroupPlan(category.rules, activePlayers.length, lang);
  warnings.push(...plan.warnings);

  if (activePlayers.length === 0) {
    return { groups: [], unassignedPlayerIds: [], warnings };
  }

  const activeById = new Map<number, Player>();
  for (const p of activePlayers) activeById.set(p.id, p);

  // If existing groups are pinned or have recorded matches, lock/preserve them
  const preservedGroups = existingGroups.filter(
    (g) => g.isPinned || g.isLocked || hasGroupStartedMatches(g)
  );
  const placedPlayerIds = new Set<number>();

  const nextGroups: TournamentGroup[] = [];

  // Only explicitly selected players in category.seedOrder receive a seed number
  const explicitSeedIds = (category.seedOrder ?? []).filter(
    (id, i, arr) => activeById.has(id) && arr.indexOf(id) === i
  );
  const seedLookup = new Map<number, number>();
  explicitSeedIds.forEach((id, idx) => seedLookup.set(id, idx + 1));

  // Re-hydrate preserved groups first
  for (const pg of preservedGroups) {
    const validSlots = pg.players.filter((slot) => activeById.has(slot.playerId));
    const removedCount = pg.players.length - validSlots.length;
    if (removedCount > 0) {
      warnings.push(
        lang === 'sk'
          ? `${pg.name}: ${removedCount} pripnutých hráčov už nepatrí do vekového rozsahu kategórie.`
          : `${pg.name}: ${removedCount} pinned player(s) are no longer in this category's age range.`
      );
    }
    const hydratedSlots = validSlots.map((s) => ({
      ...s,
      seed: s.seed ?? seedLookup.get(s.playerId),
    }));
    hydratedSlots.forEach((s) => placedPlayerIds.add(s.playerId));
    nextGroups.push({
      ...pg,
      players: hydratedSlots,
      isLocked: pg.isLocked || hasGroupStartedMatches(pg),
      matches: generateBergerSchedule(hydratedSlots, pg.id, pg.matches),
    });
  }

  // Collect pinned / pre-assigned players from NON-preserved existing groups so they stay in their group index
  const retainedByGroupIndex = new Map<number, GroupPlayerSlot[]>();
  for (const g of existingGroups) {
    if (preservedGroups.some((pg) => pg.id === g.id)) continue;
    const pinnedSlots = g.players.filter(
      (s) => (s.pinned || s.preAssigned) && activeById.has(s.playerId) && !placedPlayerIds.has(s.playerId)
    );
    if (pinnedSlots.length > 0) {
      retainedByGroupIndex.set(g.index, pinnedSlots);
      pinnedSlots.forEach((s) => placedPlayerIds.add(s.playerId));
    }
  }

  // Remaining target groups to build
  const neededGroupCount = Math.max(
    plan.groupCount,
    nextGroups.length + (retainedByGroupIndex.size > 0 ? Math.max(...retainedByGroupIndex.keys()) + 1 - nextGroups.length : 0)
  );
  const usedIndices = new Set(nextGroups.map((g) => g.index));

  const targetSizes = plan.groupSizes;
  for (let idx = 0; idx < neededGroupCount; idx++) {
    if (usedIndices.has(idx)) continue;
    const letter = groupLetter(idx);
    const gid = `g-${category.id}-${letter}`;
    const targetSz =
      targetSizes[idx] ??
      (category.rules.sizingMode === 'fixed_size'
        ? category.rules.fixedGroupSize
        : category.rules.targetGroupSize);
    const kept = (retainedByGroupIndex.get(idx) ?? []).map((s) => {
      const fresh = activeById.get(s.playerId)!;
      return {
        ...s,
        name: fresh.name,
        age: fresh.age,
        gender: fresh.gender,
        seed: seedLookup.get(s.playerId),
      };
    });

    if (kept.length > targetSz) {
      warnings.push(
        lang === 'sk'
          ? `Skupina ${letter}: pripnutí hráči (${kept.length}) prekračujú cieľovú veľkosť (${targetSz}).`
          : `Group ${letter}: pinned players (${kept.length}) exceed target size (${targetSz}).`
      );
    }

    nextGroups.push({
      id: gid,
      categoryId: category.id,
      name: `${lang === 'sk' ? 'Skupina' : 'Group'} ${letter}`,
      index: idx,
      targetSize: targetSz,
      players: kept,
      isPinned: false,
      isLocked: false,
      matches: [],
    });
  }

  // Sort groups cleanly by index
  nextGroups.sort((a, b) => a.index - b.index);

  // 1. Place explicitly seeded players first in snake order (top of groups)
  const seededRemaining = explicitSeedIds
    .filter((id) => !placedPlayerIds.has(id))
    .map((id) => activeById.get(id)!);

  // 2. Shuffle unseeded players randomly using deterministic PRNG
  const rng = simpleRng(seed * 4871 + category.id.length * 919);
  const unseededRemaining = activePlayers
    .filter((p) => !placedPlayerIds.has(p.id) && !seedLookup.has(p.id))
    .map((p) => ({ p, sort: rng() }))
    .sort((a, b) => a.sort - b.sort)
    .map((x) => x.p);

  const editableGroups = nextGroups
    .filter((g) => !g.isPinned && !g.isLocked)
    .sort((a, b) => a.index - b.index);
  const unassignedPlayerIds: number[] = [];

  for (let i = 0; i < seededRemaining.length; i++) {
    const player = seededRemaining[i];
    let candidates = editableGroups;
    if (category.rules.sizingMode === 'fixed_size') {
      candidates = editableGroups.filter((g) => g.players.length < g.targetSize);
    }
    if (candidates.length === 0) {
      unassignedPlayerIds.push(player.id);
      continue;
    }

    const preferredIdx = computeSnakeGroupIndex(i, editableGroups.length);
    const allEmptyBalanced = editableGroups.length === nextGroups.length && placedPlayerIds.size === 0;
    let chosen: TournamentGroup;
    if (allEmptyBalanced) {
      chosen =
        candidates.find((g) => g.index === preferredIdx) ??
        [...candidates].sort((a, b) => a.players.length - b.players.length || a.index - b.index)[0];
    } else {
      candidates = [...candidates].sort((a, b) => {
        if (a.players.length !== b.players.length) return a.players.length - b.players.length;
        if (a.index === preferredIdx) return -1;
        if (b.index === preferredIdx) return 1;
        return a.index - b.index;
      });
      chosen = candidates[0];
    }

    chosen.players.push({
      playerId: player.id,
      name: player.name,
      age: player.age,
      gender: player.gender,
      pinned: false,
      preAssigned: false,
      seed: seedLookup.get(player.id),
    });
  }

  for (const player of unseededRemaining) {
    let candidates = editableGroups;
    if (category.rules.sizingMode === 'fixed_size') {
      candidates = editableGroups.filter((g) => g.players.length < g.targetSize);
    }
    if (candidates.length === 0) {
      unassignedPlayerIds.push(player.id);
      continue;
    }

    // Balance group sizes evenly when placing randomly shuffled unseeded players
    const sorted = [...candidates].sort((a, b) => a.players.length - b.players.length || a.index - b.index);
    const chosen = sorted[0];
    chosen.players.push({
      playerId: player.id,
      name: player.name,
      age: player.age,
      gender: player.gender,
      pinned: false,
      preAssigned: false,
      seed: undefined,
    });
  }

  // Sort players inside editable groups by seed so the group's top seed appears at slot 01
  const finalGroups = nextGroups
    .filter((g) => g.players.length > 0 || category.rules.sizingMode === 'fixed_count' || g.isPinned || g.isLocked)
    .map((g) => {
      const sortedPlayers =
        g.isPinned || g.isLocked
          ? g.players
          : [...g.players].sort((a, b) => (a.seed ?? 9999) - (b.seed ?? 9999));
      return {
        ...g,
        players: sortedPlayers,
        matches: generateBergerSchedule(sortedPlayers, g.id, g.matches),
      };
    });

  // If fixed_size mode left players unassigned and there wasn't enough capacity, warn clearly
  if (unassignedPlayerIds.length > 0 && category.rules.sizingMode === 'fixed_size') {
    const alreadyWarned = warnings.some((w) => w.includes(String(unassignedPlayerIds.length)));
    if (!alreadyWarned) {
      warnings.push(
        lang === 'sk'
          ? `${unassignedPlayerIds.length} hráčov zostalo nepriradených kvôli pevnej veľkosti skupiny.`
          : `${unassignedPlayerIds.length} player(s) remain unassigned due to fixed group size.`
      );
    }
  }

  return { groups: finalGroups, unassignedPlayerIds, warnings };
}

// ---------------------------------------------------------------------------
// Play-off Standings & Bracket Preview
// ---------------------------------------------------------------------------

export interface GroupStandingRow {
  playerId: number;
  name: string;
  wins: number;
  losses: number;
  played: number;
  scoreDiff: number;
}

export function computeGroupStandings(group: TournamentGroup): GroupStandingRow[] {
  const rows = new Map<number, GroupStandingRow>();
  for (const p of group.players) {
    rows.set(p.playerId, {
      playerId: p.playerId,
      name: p.name,
      wins: 0,
      losses: 0,
      played: 0,
      scoreDiff: 0,
    });
  }

  for (const m of group.matches) {
    if (m.status !== 'completed' || m.homeScore === null || m.awayScore === null) continue;
    const h = rows.get(m.homeId);
    const a = rows.get(m.awayId);
    if (!h || !a) continue;
    h.played++;
    a.played++;
    h.scoreDiff += m.homeScore - m.awayScore;
    a.scoreDiff += m.awayScore - m.homeScore;
    if (m.homeScore > m.awayScore) {
      h.wins++;
      a.losses++;
    } else if (m.awayScore > m.homeScore) {
      a.wins++;
      h.losses++;
    }
  }

  return Array.from(rows.values()).sort(
    (a, b) => b.wins - a.wins || b.scoreDiff - a.scoreDiff || a.name.localeCompare(b.name)
  );
}

export function buildPlayoffBracket(
  category: Category,
  groups: TournamentGroup[]
): PlayoffPairing[] {
  if (!category.rules.playoffEnabled || groups.length === 0) return [];
  const qualifiers: Array<{ label: string; name: string }> = [];

  for (const g of groups) {
    const standings = computeGroupStandings(g);
    const letter = groupLetter(g.index);
    const take = Math.min(category.rules.qualifiersPerGroup, standings.length);
    for (let pos = 0; pos < take; pos++) {
      qualifiers.push({
        label: `${pos + 1}${letter}`,
        name: standings[pos].name,
      });
    }
  }

  if (category.rules.bracketFormat === 'top_4' && qualifiers.length > 4) {
    qualifiers.length = 4;
  }

  const pairings: PlayoffPairing[] = [];
  const half = Math.floor(qualifiers.length / 2);
  for (let i = 0; i < half; i++) {
    const q1 = qualifiers[i];
    const q2 = qualifiers[qualifiers.length - 1 - i];
    pairings.push({
      id: `po-${category.id}-${i}`,
      seedLabel: `${q1.label} vs ${q2.label}`,
      homeName: `${q1.name} (${q1.label})`,
      awayName: `${q2.name} (${q2.label})`,
      round: 1,
    });
  }
  return pairings;
}
