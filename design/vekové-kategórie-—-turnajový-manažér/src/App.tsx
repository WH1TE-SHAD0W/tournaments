/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  Braces,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Columns2,
  Combine,
  Download,
  Flag,
  GitMerge,
  GripVertical,
  HelpCircle,
  History,
  LayoutGrid,
  Link2,
  Lock,
  LogOut,
  MapPin,
  Menu,
  Pencil,
  Play,
  Plus,
  Radio,
  RotateCcw,
  Rows2,
  Search,
  Settings,
  Shuffle,
  SlidersHorizontal,
  Trash2,
  Trophy,
  Unlink2,
  Unlock,
  Users,
  X,
} from 'lucide-react';
import {
  BoundaryMode,
  Category,
  CategoryGender,
  CategoryRules,
  CategoryStage,
  Gender,
  GenderFilter,
  Lang,
  Player,
  TournamentGroup,
  buildGroupsForCategory,
  buildSeedPreviewRows,
  canReopenRegistration,
  clamp,
  computeGroupPlan,
  countCategoryRecordedMatches,
  createDefaultRules,
  formatFormatLine,
  formatRulesSummary,
  generateBergerSchedule,
  hasGroupStartedMatches,
} from './types/tournament';
import { RulesModal } from './components/RulesModal';
import { GroupsView } from './components/GroupsView';
import { SettingsView, TournamentMeta } from './components/SettingsView';
import { BracketView } from './components/BracketView';

// ---------------------------------------------------------------------------
// Localization & Constants
// ---------------------------------------------------------------------------

interface ToastMessage {
  id: number;
  title: string;
  detail?: string;
  tone: 'orange' | 'emerald' | 'amber' | 'rose';
}

interface DragState {
  categoryId: string;
  side: 'left' | 'right';
  startX: number;
  containerWidth: number;
  initialCategories: Category[];
  currentAge: number;
}

interface HoverInfo {
  age: number;
  xPercent: number;
}

const TOTAL_PLAYERS = 120;

const COLOR_PALETTE = [
  '#f97316', // Tournament orange
  '#38bdf8', // Sky
  '#fb7185', // Rose
  '#34d399', // Emerald
  '#a78bfa', // Violet
  '#fbbf24', // Amber
  '#2dd4bf', // Teal
  '#60a5fa', // Blue
];

const STAGES: CategoryStage[] = ['registration', 'started', 'groups', 'playoff', 'done'];

const DICT = {
  sk: {
    appTitle: 'Vekové kategórie',
    navTimeline: 'Časová os',
    navCategories: 'Kategórie',
    navPlayers: 'Hráči',
    newCategory: 'Nová kategória',
    assignedSummary: (assigned: number, total: number) =>
      `${assigned} / ${total} hráčov priradených`,
    unassignedWarning: (n: number) => `${n} nepriradených`,
    overlapWarning: (n: number) => `${n} v prekrytí`,
    allCovered: 'Plné pokrytie bez medzier',
    linkedMode: 'Prepojené hranice',
    freeMode: 'Voľný rozsah',
    maxAge: 'Max. vek',
    shuffleAges: 'Premiešať veky',
    resetDefaults: 'Obnoviť predvolené',
    inspectPlayers: 'Hráči',
    fixGaps: 'Vyplniť medzery',
    filterAll: 'Všetci',
    filterMixed: 'Bez rozdelenia',
    filterMen: 'Muži',
    filterWomen: 'Ženy',
    timelineHint: 'Ťahaním bočných okrajov upravíte vekové hranice · na bloku môžete rozdeliť alebo zlúčiť pohlavia (M / Ž)',
    laneMen: 'Muži',
    laneWomen: 'Ženy',
    laneAll: 'Všetci',
    ageLabel: 'Vek',
    playersAtAge: 'Hráči v tomto veku',
    cumulative: 'Kumulatívne',
    coveredBy: 'Kategórie',
    gapLabel: 'Medzera (nepriradení)',
    overlapLabel: 'Prekrytie',
    yearsShort: 'r.',
    yearsSuffix: 'rokov',
    playersWord: 'hráčov',
    playerWord1: 'hráč',
    playerWord24: 'hráči',
    formatLine: 'Skupiny · Bergerov rozpis · Play-off',
    minAge: 'Od veku',
    maxAgeInput: 'Do veku',
    gender: 'Pohlavie',
    categoryName: 'Názov kategórie',
    categoryNamePlaceholder: 'napr. Juniori U19',
    colorLabel: 'Farba',
    stageLabel: 'Fáza',
    createAction: 'Vytvoriť kategóriu',
    cancel: 'Zrušiť',
    matchingNow: (n: number) => `Aktuálne zodpovedá ${n} hráčom`,
    rename: 'Premenovať',
    split: 'Rozdeliť',
    merge: 'Zlúčiť',
    delete: 'Odstrániť',
    confirmDelete: 'Potvrdiť',
    launchCategory: 'Spustiť kategóriu',
    noCategoriesMatch: 'Žiadne kategórie nezodpovedajú filtru.',
    showAllCategories: 'Zobraziť všetky kategórie',
    inspectorTitle: 'Zoznam hráčov',
    inspectorSub: (total: number) => `Úprava veku sa okamžite prejaví na časovej osi a v kartách (${total} hráčov).`,
    searchPlayers: 'Hľadať podľa mena...',
    assignAll: 'Všetky stavy',
    assignAssigned: 'Priradení',
    assignUnassigned: 'Nepriradení',
    assignOverlap: 'Prekrytie',
    sortAgeAsc: 'Vek ↑',
    sortAgeDesc: 'Vek ↓',
    sortName: 'Meno A–Z',
    colPlayer: 'Hráč',
    colGender: 'Pohlavie',
    colAge: 'Vek',
    colCategory: 'Kategória',
    unassignedTag: 'Nepriradený',
    overlapTag: (n: number) => `Prekrytie (${n})`,
    emptyPlayers: 'Pre zadané filtre neboli nájdení žiadni hráči.',
    clearFilters: 'Zrušiť filtre',
    previewTitle: 'Náhľad spustenia kategórie',
    previewGroups: 'Počet skupín',
    previewMatches: 'Zápasov v skupinách',
    previewQualifiers: 'Postupuje do play-off',
    previewRoster: 'Náhľad nasadených hráčov',
    previewEmpty: 'V tejto kategórii zatiaľ nie sú žiadni hráči. Posuňte jej vekové hranice na časovej osi.',
    previewStartBtn: 'Spustiť do skupinovej fázy',
    close: 'Zavrieť',
    toastShuffled: 'Vekové rozloženie hráčov bolo premiešané',
    toastReset: 'Predvolené kategórie a veky boli obnovené',
    toastCreated: (name: string) => `Kategória „${name}“ bola vytvorená`,
    toastSplit: (a: string, b: string) => `Rozdelené na „${a}“ a „${b}“`,
    toastMerged: (name: string) => `Zlúčené do kategórie „${name}“`,
    toastDeleted: (name: string) => `Kategória „${name}“ bola odstránená`,
    toastLaunched: (name: string) => `Kategória „${name}“ bola prepnutá do skupinovej fázy`,
    toastGapsFixed: 'Medzery na časovej osi boli dorovnané',
    toastCannotSplit: 'Kategóriu s rozsahom 1 roka nie je možné ďalej rozdeliť.',
    toastNoNeighbor: 'Pre zlúčenie nebola nájdená kompatibilná susedná kategória.',
    toastSplitGender: (a: string, b: string) => `Rozdelené podľa pohlavia na „${a}“ a „${b}“`,
    toastMergedGender: (name: string) => `Zlúčené pohlavia do kategórie „${name}“`,
    toastNoGenderPartner: 'Pre zlúčenie nebola nájdená prekrývajúca sa kategória opačného pohlavia.',
    splitGender: 'Rozdeliť M/Ž',
    mergeGender: 'Zlúčiť M+Ž',
    splitAgeTitle: 'Rozdeliť vekový rozsah na polovicu',
    mergeAgeTitle: 'Zlúčiť so susednou vekovou kategóriou',
    splitGenderTitle: 'Rozdeliť horizontálne na Muži a Ženy',
    mergeGenderTitle: 'Zlúčiť Muži a Ženy do spoločnej kategórie',
    mixedWord: 'Spoločná',
    newDivisionShort: 'Nová divízia',
    newDivisionLabel: 'Divízia',
    newDivisionTitle: (start: number, end: number, genderLabel: string) =>
      `Kliknite pre vytvorenie novej divízie: ${genderLabel} ${start}–${end}`,
    toastDivisionCreated: (name: string) => `Nová divízia „${name}“ pridaná`,
    splitAgeShort: 'Rozdeliť vek',
    mergeAgeShort: 'Zlúčiť vek',
    stages: {
      registration: 'Prihlasovanie',
      started: 'Začatá',
      groups: 'Skupinová fáza',
      playoff: 'Play-off',
      done: 'Dokončená',
    },
    genders: {
      all: 'Bez rozdelenia',
      M: 'Muži',
      F: 'Ženy',
    },
    gendersShort: {
      all: 'Všetci',
      M: 'M',
      F: 'Ž',
    },
    ofTotal: (pct: number) => `${pct} % z fondu`,
    plusSuffix: '+',
  },
  en: {
    appTitle: 'Age Categories',
    navTimeline: 'Timeline',
    navCategories: 'Categories',
    navPlayers: 'Players',
    newCategory: 'New category',
    assignedSummary: (assigned: number, total: number) =>
      `${assigned} / ${total} players assigned`,
    unassignedWarning: (n: number) => `${n} unassigned`,
    overlapWarning: (n: number) => `${n} overlapping`,
    allCovered: 'Full coverage with no gaps',
    linkedMode: 'Linked borders',
    freeMode: 'Free range',
    maxAge: 'Max age',
    shuffleAges: 'Shuffle ages',
    resetDefaults: 'Reset defaults',
    inspectPlayers: 'Players',
    fixGaps: 'Fill gaps',
    filterAll: 'All',
    filterMixed: 'Mixed',
    filterMen: 'Men',
    filterWomen: 'Women',
    timelineHint: 'Drag side edges to adjust age boundaries · hover a block to split or merge genders (M / W)',
    laneMen: 'Men',
    laneWomen: 'Women',
    laneAll: 'All',
    ageLabel: 'Age',
    playersAtAge: 'Players at this age',
    cumulative: 'Cumulative',
    coveredBy: 'Categories',
    gapLabel: 'Gap (unassigned)',
    overlapLabel: 'Overlap',
    yearsShort: 'y',
    yearsSuffix: 'years',
    playersWord: 'players',
    playerWord1: 'player',
    playerWord24: 'players',
    formatLine: 'Groups · Berger round-robin · Play-off',
    minAge: 'Min age',
    maxAgeInput: 'Max age',
    gender: 'Gender',
    categoryName: 'Category name',
    categoryNamePlaceholder: 'e.g. Juniors U19',
    colorLabel: 'Color',
    stageLabel: 'Stage',
    createAction: 'Create category',
    cancel: 'Cancel',
    matchingNow: (n: number) => `Currently matches ${n} players`,
    rename: 'Rename',
    split: 'Split',
    merge: 'Merge',
    delete: 'Delete',
    confirmDelete: 'Confirm',
    launchCategory: 'Launch category',
    noCategoriesMatch: 'No categories match the current filter.',
    showAllCategories: 'Show all categories',
    inspectorTitle: 'Player Pool Inspector',
    inspectorSub: (total: number) => `Age edits recalculate the timeline and cards immediately (${total} players).`,
    searchPlayers: 'Search by name...',
    assignAll: 'All statuses',
    assignAssigned: 'Assigned',
    assignUnassigned: 'Unassigned',
    assignOverlap: 'Overlapping',
    sortAgeAsc: 'Age ↑',
    sortAgeDesc: 'Age ↓',
    sortName: 'Name A–Z',
    colPlayer: 'Player',
    colGender: 'Gender',
    colAge: 'Age',
    colCategory: 'Category',
    unassignedTag: 'Unassigned',
    overlapTag: (n: number) => `Overlap (${n})`,
    emptyPlayers: 'No players match the current filters.',
    clearFilters: 'Clear filters',
    previewTitle: 'Category Launch Preview',
    previewGroups: 'Groups',
    previewMatches: 'Group matches',
    previewQualifiers: 'Play-off qualifiers',
    previewRoster: 'Seeded roster preview',
    previewEmpty: 'No players currently fall into this category. Expand its age range on the timeline.',
    previewStartBtn: 'Advance to Group Stage',
    close: 'Close',
    toastShuffled: 'Player ages have been reseeded',
    toastReset: 'Default categories and player ages restored',
    toastCreated: (name: string) => `Created category "${name}"`,
    toastSplit: (a: string, b: string) => `Split into "${a}" and "${b}"`,
    toastMerged: (name: string) => `Merged into "${name}"`,
    toastDeleted: (name: string) => `Deleted category "${name}"`,
    toastLaunched: (name: string) => `"${name}" moved to Group Stage`,
    toastGapsFixed: 'Timeline gaps have been closed',
    toastCannotSplit: 'A 1-year category cannot be split further.',
    toastNoNeighbor: 'No compatible adjacent category found to merge.',
    toastSplitGender: (a: string, b: string) => `Split by gender into "${a}" and "${b}"`,
    toastMergedGender: (name: string) => `Merged genders into "${name}"`,
    toastNoGenderPartner: 'No overlapping opposite-gender category found to merge.',
    splitGender: 'Split M/W',
    mergeGender: 'Merge M+W',
    splitAgeTitle: 'Split age range at midpoint',
    mergeAgeTitle: 'Merge with adjacent age category',
    splitGenderTitle: 'Split horizontally into Men and Women',
    mergeGenderTitle: 'Merge Men and Women into a mixed category',
    mixedWord: 'Mixed',
    newDivisionShort: 'New division',
    newDivisionLabel: 'Division',
    newDivisionTitle: (start: number, end: number, genderLabel: string) =>
      `Click to create new division: ${genderLabel} ${start}–${end}`,
    toastDivisionCreated: (name: string) => `New division "${name}" created`,
    splitAgeShort: 'Split age',
    mergeAgeShort: 'Merge age',
    stages: {
      registration: 'Registration',
      started: 'Started',
      groups: 'Group Stage',
      playoff: 'Play-off',
      done: 'Completed',
    },
    genders: {
      all: 'Mixed / Open',
      M: 'Men',
      F: 'Women',
    },
    gendersShort: {
      all: 'All',
      M: 'M',
      F: 'W',
    },
    ofTotal: (pct: number) => `${pct}% of pool`,
    plusSuffix: '+',
  },
} as const;

// ---------------------------------------------------------------------------
// Deterministic Seeded PRNG & Player Pool Generator
// ---------------------------------------------------------------------------

function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s += 0x6d2b79f5;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MALE_FIRST = [
  'Jakub', 'Martin', 'Tomáš', 'Michal', 'Lukáš', 'Peter', 'Marek', 'Dávid',
  'Filip', 'Adam', 'Samuel', 'Matúš', 'Juraj', 'Ján', 'Patrik', 'Ondrej',
  'Róbert', 'Ivan', 'Štefan', 'Richard', 'Dominik', 'Daniel', 'Branislav', 'Vladimír',
];

const FEMALE_FIRST = [
  'Lucia', 'Zuzana', 'Katarína', 'Mária', 'Jana', 'Petra', 'Ema', 'Sofia',
  'Natália', 'Simona', 'Barbora', 'Veronika', 'Kristína', 'Hana', 'Laura', 'Michaela',
  'Viktória', 'Nina', 'Elena', 'Anna', 'Tereza', 'Lenka', 'Monika', 'Adriana',
];

const LAST_NAMES_M = [
  'Kováč', 'Novák', 'Varga', 'Tóth', 'Nagy', 'Baláž', 'Molnár', 'Horváth',
  'Lukáč', 'Polák', 'Kollár', 'Kučera', 'Bielik', 'Gajdoš', 'Král', 'Hudák',
  'Kmeť', 'Šimko', 'Oravec', 'Ďuriš', 'Sýkora', 'Rybár', 'Hruška', 'Majer',
];

const LAST_NAMES_F = [
  'Kováčová', 'Nováková', 'Vargová', 'Tóthová', 'Nagyová', 'Balážová', 'Molnárová', 'Horváthová',
  'Lukáčová', 'Poláková', 'Kollárová', 'Kučerová', 'Bieliková', 'Gajdošová', 'Králová', 'Hudáková',
  'Kmeťová', 'Šimková', 'Oravcová', 'Ďurišová', 'Sýkorová', 'Rybárová', 'Hrušková', 'Majerová',
];

function gaussianSample(rng: () => number, mean: number, stdDev: number): number {
  const u1 = Math.max(rng(), 1e-7);
  const u2 = rng();
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  return mean + z * stdDev;
}

function generatePlayers(seed: number): Player[] {
  const rng = createRng(seed * 9973 + 4219);
  const players: Player[] = [];

  for (let i = 0; i < TOTAL_PLAYERS; i++) {
    // Realistic tournament gender split (~60% M, ~40% F)
    const gender: Gender = rng() < 0.6 ? 'M' : 'F';

    // Multi-modal realistic sports tournament age distribution
    const bucket = rng();
    let rawAge: number;
    if (bucket < 0.19) {
      rawAge = gaussianSample(rng, 13.5, 2.8); // Youth / Deti
    } else if (bucket < 0.56) {
      rawAge = gaussianSample(rng, 26.5, 4.9); // Young adults / Open
    } else if (bucket < 0.84) {
      rawAge = gaussianSample(rng, 44.0, 5.2); // Masters
    } else {
      rawAge = gaussianSample(rng, 62.5, 6.8); // Veterans / Seniors
    }
    const age = Math.max(6, Math.min(86, Math.round(rawAge)));

    const first =
      gender === 'M'
        ? MALE_FIRST[Math.floor(rng() * MALE_FIRST.length)]
        : FEMALE_FIRST[Math.floor(rng() * FEMALE_FIRST.length)];
    const last =
      gender === 'M'
        ? LAST_NAMES_M[Math.floor(rng() * LAST_NAMES_M.length)]
        : LAST_NAMES_F[Math.floor(rng() * LAST_NAMES_F.length)];

    players.push({
      id: i + 1,
      name: `${first} ${last}`,
      age,
      gender,
    });
  }

  return players;
}

function getDefaultCategories(lang: Lang): Category[] {
  const mk = (
    id: string,
    name: string,
    minAge: number,
    maxAge: number,
    gender: CategoryGender,
    color: string,
    stage: CategoryStage,
    ruleOverrides?: Partial<CategoryRules>
  ): Category => ({
    id,
    name,
    minAge,
    maxAge,
    gender,
    color,
    stage,
    rules: createDefaultRules(ruleOverrides),
    registrationLocked: stage !== 'registration',
    lockedAt: stage !== 'registration' ? new Date().toISOString() : null,
    snapshotPlayerIds: null,
    playoffGenerated: false,
  });

  if (lang === 'en') {
    return [
      mk('cat-youth', 'Youth', 0, 17, 'all', '#f97316', 'registration', { sizingMode: 'auto', targetGroupSize: 4 }),
      mk('cat-m-open', 'Men 18–35', 18, 35, 'M', '#38bdf8', 'groups', { sizingMode: 'auto', targetGroupSize: 4 }),
      mk('cat-f-open', 'Women 18–35', 18, 35, 'F', '#fb7185', 'groups', { sizingMode: 'fixed_count', fixedGroupCount: 3 }),
      mk('cat-m-masters', 'Men 36–54', 36, 54, 'M', '#34d399', 'started', { sizingMode: 'fixed_size', fixedGroupSize: 4 }),
      mk('cat-f-masters', 'Women 36–54', 36, 54, 'F', '#a78bfa', 'registration', { playoffEnabled: false, targetGroupSize: 4 }),
      mk('cat-vet', 'Veterans', 55, 100, 'all', '#fbbf24', 'registration', { targetGroupSize: 4, qualifiersPerGroup: 2 }),
    ];
  }
  return [
    mk('cat-youth', 'Deti & Juniori', 0, 17, 'all', '#f97316', 'registration', { sizingMode: 'auto', targetGroupSize: 4 }),
    mk('cat-m-open', 'Muži 18–35', 18, 35, 'M', '#38bdf8', 'groups', { sizingMode: 'auto', targetGroupSize: 4 }),
    mk('cat-f-open', 'Ženy 18–35', 18, 35, 'F', '#fb7185', 'groups', { sizingMode: 'fixed_count', fixedGroupCount: 3 }),
    mk('cat-m-masters', 'Muži 36–54', 36, 54, 'M', '#34d399', 'started', { sizingMode: 'fixed_size', fixedGroupSize: 4 }),
    mk('cat-f-masters', 'Ženy 36–54', 36, 54, 'F', '#a78bfa', 'registration', { playoffEnabled: false, targetGroupSize: 4 }),
    mk('cat-vet', 'Veteráni', 55, 100, 'all', '#fbbf24', 'registration', { targetGroupSize: 4, qualifiersPerGroup: 2 }),
  ];
}

function seedInitialGroups(
  categories: Category[],
  players: Player[],
  lang: Lang
): { groups: TournamentGroup[]; unassigned: Record<string, number[]> } {
  const groups: TournamentGroup[] = [];
  const unassigned: Record<string, number[]> = {};

  for (const cat of categories) {
    // Seed initial groups for categories already past registration (or Youth preview)
    if (cat.stage === 'registration' && cat.id !== 'cat-youth') continue;
    const active = players.filter(
      (p) =>
        p.age >= cat.minAge &&
        p.age <= cat.maxAge &&
        (cat.gender === 'all' || p.gender === cat.gender)
    );
    const res = buildGroupsForCategory(cat, active, [], 1, lang);

    // Annotate realistic demo pinned & pre-assigned players like the reference screenshot
    const seeded = res.groups.map((g, gi) => ({
      ...g,
      players: g.players.map((slot, si) => {
        if ((gi === 0 || gi === 1) && si === 0) return { ...slot, pinned: true };
        if (gi === 3 && si === g.players.length - 1) return { ...slot, preAssigned: true };
        return slot;
      }),
    }));

    groups.push(...seeded);
    if (res.unassignedPlayerIds.length > 0) unassigned[cat.id] = res.unassignedPlayerIds;
  }

  return { groups, unassigned };
}

// ---------------------------------------------------------------------------
// Utility Helpers
// ---------------------------------------------------------------------------

function gendersCompatible(a: CategoryGender, b: CategoryGender): boolean {
  return a === 'all' || b === 'all' || a === b;
}

function playerMatchesCategory(p: Player, c: Category): boolean {
  return (
    p.age >= c.minAge &&
    p.age <= c.maxAge &&
    (c.gender === 'all' || c.gender === p.gender)
  );
}

function formatPlayersCount(count: number, lang: Lang): string {
  const t = DICT[lang];
  if (lang === 'en') return count === 1 ? t.playerWord1 : t.playersWord;
  if (count === 1) return t.playerWord1;
  if (count >= 2 && count <= 4) return t.playerWord24;
  return t.playersWord;
}

function hexToRgba(hex: string, alpha: number): string {
  const cleaned = hex.replace('#', '');
  const r = parseInt(cleaned.substring(0, 2), 16);
  const g = parseInt(cleaned.substring(2, 4), 16);
  const b = parseInt(cleaned.substring(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function getCategoryMonogram(name: string): string {
  const words = name
    .replace(/[&·\-–()]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return 'K';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  const second = words[1];
  if (/^\d/.test(second)) return `${words[0][0]}${second.match(/^\d+/)?.[0] ?? ''}`.slice(0, 3).toUpperCase();
  return `${words[0][0]}${second[0]}`.toUpperCase();
}

/**
 * Computes linked boundary update using BFS across compatible touching edges
 * so dragging a divider shrinks one side and expands the other seamlessly
 * without leaving gaps or overlaps.
 */
function applyLinkedEdgeChange(
  initial: Category[],
  categoryId: string,
  side: 'left' | 'right',
  rawTargetAge: number,
  maxTimelineAge: number
): Category[] {
  const targetCat = initial.find((c) => c.id === categoryId);
  if (!targetCat) return initial;

  const isMovingLeft = side === 'left';
  const oldVal = isMovingLeft ? targetCat.minAge : targetCat.maxAge;
  const clampedDeltaTarget = clamp(Math.round(rawTargetAge), 0, maxTimelineAge);
  if (clampedDeltaTarget === oldVal) return initial;

  // Identify boundary seam value:
  // If moving right edge (oldVal), seam is between oldVal (left side) and oldVal + 1 (right side)
  // If moving left edge (oldVal), seam is between oldVal - 1 (left side) and oldVal (right side)
  const leftSeam = isMovingLeft ? oldVal - 1 : oldVal;
  const rightSeam = leftSeam + 1;

  const leftIds = new Set<string>();
  const rightIds = new Set<string>();
  const queue: Array<{ id: string; group: 'left' | 'right' }> = [
    { id: targetCat.id, group: isMovingLeft ? 'right' : 'left' },
  ];

  if (isMovingLeft) rightIds.add(targetCat.id);
  else leftIds.add(targetCat.id);

  while (queue.length > 0) {
    const curr = queue.shift()!;
    const currCat = initial.find((c) => c.id === curr.id)!;

    for (const candidate of initial) {
      if (!gendersCompatible(currCat.gender, candidate.gender)) continue;

      if (curr.group === 'left') {
        if (candidate.minAge === rightSeam && !rightIds.has(candidate.id)) {
          rightIds.add(candidate.id);
          queue.push({ id: candidate.id, group: 'right' });
        }
      } else {
        if (candidate.maxAge === leftSeam && !leftIds.has(candidate.id)) {
          leftIds.add(candidate.id);
          queue.push({ id: candidate.id, group: 'left' });
        }
      }
    }
  }

  // Compute allowable range for the new leftSeam so no linked category collapses < 1 age unit
  let minAllowedSeam = 0;
  let maxAllowedSeam = maxTimelineAge;

  leftIds.forEach((id) => {
    const c = initial.find((x) => x.id === id)!;
    // c.maxAge will become newLeftSeam; must be >= c.minAge
    minAllowedSeam = Math.max(minAllowedSeam, c.minAge);
  });

  rightIds.forEach((id) => {
    const c = initial.find((x) => x.id === id)!;
    // c.minAge will become newLeftSeam + 1; must be <= c.maxAge
    maxAllowedSeam = Math.min(maxAllowedSeam, c.maxAge - 1);
  });

  // If moving an outer edge with no opposing side
  if (leftIds.size === 0) minAllowedSeam = -1;
  if (rightIds.size === 0) maxAllowedSeam = maxTimelineAge;

  if (minAllowedSeam > maxAllowedSeam) return initial;

  const desiredSeam = isMovingLeft ? clampedDeltaTarget - 1 : clampedDeltaTarget;
  const newLeftSeam = clamp(desiredSeam, minAllowedSeam, maxAllowedSeam);

  return initial.map((c) => {
    if (leftIds.has(c.id)) return { ...c, maxAge: newLeftSeam };
    if (rightIds.has(c.id)) return { ...c, minAge: newLeftSeam + 1 };
    return c;
  });
}

function getStageColorClasses(stage: CategoryStage, active: boolean): string {
  if (!active) {
    return 'bg-[#0b0d13] text-[#8b90a3] border-[#232634] hover:text-white hover:border-[#353a4f] hover:bg-[#141720]';
  }
  switch (stage) {
    case 'registration':
      return 'bg-[#ff6b1a]/12 text-[#ff9357] border-[#ff6b1a]/75';
    case 'started':
      return 'bg-[#38bdf8]/12 text-[#7dd3fc] border-[#38bdf8]/65';
    case 'groups':
      return 'bg-[#ff6b1a]/14 text-[#ffb085] border-[#ff6b1a]/80';
    case 'playoff':
      return 'bg-[#a78bfa]/14 text-[#c4b5fd] border-[#a78bfa]/65';
    case 'done':
      return 'bg-[#34d399]/14 text-[#6ee7b7] border-[#34d399]/65';
  }
}

const STORAGE_KEY = 'vk_tournament_v1_state';

type AppView = 'categories' | 'groups' | 'settings' | 'bracket';

const DEFAULT_TOURNAMENT_META: TournamentMeta = {
  name: 'Vianočný turnaj - Starostu Obce',
  location: 'Výčapy Opatovce',
  date: '2026-12-28',
  status: 'draft',
  tables: [
    { id: 't1', name: 'Stol 1' },
    { id: 't2', name: 'Stol 2' },
    { id: 't3', name: 'Stol 3' },
    { id: 't4', name: 'Stol 4' },
  ],
};

interface PersistedState {
  lang: Lang;
  seed: number;
  players: Player[];
  categories: Category[];
  groups: TournamentGroup[];
  unassignedByCategory: Record<string, number[]>;
  maxTimelineAge: number;
  boundaryMode: BoundaryMode;
  tournamentMeta?: TournamentMeta;
}

function loadPersistedState(): PersistedState | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    if (!Array.isArray(parsed.categories) || !Array.isArray(parsed.players)) return null;
    // Hydrate any missing rule/lock fields from older saved versions
    const categories: Category[] = parsed.categories.map((c) => ({
      ...c,
      rules: c.rules ? { ...createDefaultRules(), ...c.rules } : createDefaultRules(),
      registrationLocked: Boolean(c.registrationLocked),
      lockedAt: c.lockedAt ?? null,
      snapshotPlayerIds: Array.isArray(c.snapshotPlayerIds) ? c.snapshotPlayerIds : null,
      seedOrder: Array.isArray(c.seedOrder) ? c.seedOrder : undefined,
      playoffGenerated: Boolean(c.playoffGenerated),
    }));
    const rawMeta = parsed.tournamentMeta;
    const tournamentMeta: TournamentMeta =
      rawMeta && typeof rawMeta === 'object'
        ? {
            name: typeof rawMeta.name === 'string' && rawMeta.name.trim() ? rawMeta.name : DEFAULT_TOURNAMENT_META.name,
            location:
              typeof rawMeta.location === 'string' ? rawMeta.location : DEFAULT_TOURNAMENT_META.location,
            date: typeof rawMeta.date === 'string' && rawMeta.date ? rawMeta.date : DEFAULT_TOURNAMENT_META.date,
            status:
              rawMeta.status === 'live' || rawMeta.status === 'done' || rawMeta.status === 'draft'
                ? rawMeta.status
                : 'draft',
            tables:
              Array.isArray(rawMeta.tables) && rawMeta.tables.length > 0
                ? rawMeta.tables
                : DEFAULT_TOURNAMENT_META.tables,
          }
        : DEFAULT_TOURNAMENT_META;
    return {
      lang: parsed.lang === 'en' ? 'en' : 'sk',
      seed: typeof parsed.seed === 'number' ? parsed.seed : 1,
      players: parsed.players,
      categories,
      groups: Array.isArray(parsed.groups) ? parsed.groups : [],
      unassignedByCategory:
        parsed.unassignedByCategory && typeof parsed.unassignedByCategory === 'object'
          ? parsed.unassignedByCategory
          : {},
      maxTimelineAge: typeof parsed.maxTimelineAge === 'number' ? parsed.maxTimelineAge : 100,
      boundaryMode: parsed.boundaryMode === 'free' ? 'free' : 'linked',
      tournamentMeta,
    };
  } catch {
    return null;
  }
}

function getInitialUrlState(): { view: AppView; category: string } {
  try {
    const params = new URLSearchParams(window.location.search);
    const viewParam = params.get('view');
    const catParam = params.get('category');
    let view: AppView = 'categories';
    if (viewParam === 'groups') view = 'groups';
    else if (viewParam === 'settings') view = 'settings';
    else if (viewParam === 'bracket') view = 'bracket';
    return {
      view,
      category: catParam && catParam.trim() ? catParam : 'all',
    };
  } catch {
    return { view: 'categories', category: 'all' };
  }
}

// ---------------------------------------------------------------------------
// Main Application Component
// ---------------------------------------------------------------------------

export default function App() {
  const initialRef = useRef<{
    persisted: PersistedState | null;
    url: { view: AppView; category: string };
    defaultCats: Category[];
    defaultPlayers: Player[];
    defaultSeeded: { groups: TournamentGroup[]; unassigned: Record<string, number[]> };
  } | null>(null);

  if (!initialRef.current) {
    const persisted = loadPersistedState();
    const url = getInitialUrlState();
    const defaultPlayers = persisted ? [] : generatePlayers(1);
    const defaultCats = persisted ? [] : getDefaultCategories('sk');
    const defaultSeeded = persisted
      ? { groups: [], unassigned: {} }
      : seedInitialGroups(defaultCats, defaultPlayers, 'sk');
    initialRef.current = { persisted, url, defaultCats, defaultPlayers, defaultSeeded };
  }

  const init = initialRef.current;

  const [lang, setLang] = useState<Lang>(init.persisted?.lang ?? 'sk');
  const [seed, setSeed] = useState<number>(init.persisted?.seed ?? 1);
  const [players, setPlayers] = useState<Player[]>(init.persisted?.players ?? init.defaultPlayers);
  const [categories, setCategories] = useState<Category[]>(
    init.persisted?.categories ?? init.defaultCats
  );
  const [groups, setGroups] = useState<TournamentGroup[]>(
    init.persisted?.groups ?? init.defaultSeeded.groups
  );
  const [unassignedByCategory, setUnassignedByCategory] = useState<Record<string, number[]>>(
    init.persisted?.unassignedByCategory ?? init.defaultSeeded.unassigned
  );
  const [tournamentMeta, setTournamentMeta] = useState<TournamentMeta>(
    init.persisted?.tournamentMeta ?? DEFAULT_TOURNAMENT_META
  );
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  const [activeView, setActiveView] = useState<AppView>(init.url.view);
  const [selectedGroupCategoryId, setSelectedGroupCategoryId] = useState<string>(init.url.category);

  const [maxTimelineAge, setMaxTimelineAge] = useState<number>(init.persisted?.maxTimelineAge ?? 100);
  const [boundaryMode, setBoundaryMode] = useState<BoundaryMode>(
    init.persisted?.boundaryMode ?? 'linked'
  );
  const [genderFilter, setGenderFilter] = useState<GenderFilter>('all');

  const [hoveredCategoryId, setHoveredCategoryId] = useState<string | null>(null);
  const [focusedCategoryId, setFocusedCategoryId] = useState<string | null>(null);
  const [hoverInfo, setHoverInfo] = useState<HoverInfo | null>(null);
  const [dragState, setDragState] = useState<DragState | null>(null);

  // Inline create form
  const [newName, setNewName] = useState('');
  const [newMin, setNewMin] = useState<number>(0);
  const [newMax, setNewMax] = useState<number>(120);
  const [newGender, setNewGender] = useState<CategoryGender>('all');
  const [newColor, setNewColor] = useState<string>(COLOR_PALETTE[0]);

  // Inline card states & modals
  const [editingNameId, setEditingNameId] = useState<string | null>(null);
  const [editingNameValue, setEditingNameValue] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [rulesModalCategoryId, setRulesModalCategoryId] = useState<string | null>(null);
  const [reopenOverrideCategoryId, setReopenOverrideCategoryId] = useState<string | null>(null);

  // Drawers & Toasts
  const [showInspector, setShowInspector] = useState(false);
  const [inspectorSearch, setInspectorSearch] = useState('');
  const [inspectorGender, setInspectorGender] = useState<'all' | 'M' | 'F'>('all');
  const [inspectorStatus, setInspectorStatus] = useState<'all' | 'assigned' | 'unassigned' | 'overlap'>('all');
  const [inspectorSort, setInspectorSort] = useState<'ageAsc' | 'ageDesc' | 'name'>('ageAsc');

  const [launchPreviewId, setLaunchPreviewId] = useState<string | null>(null);
  const [seedDragPlayerId, setSeedDragPlayerId] = useState<number | null>(null);
  const [seedDragOverPlayerId, setSeedDragOverPlayerId] = useState<number | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const timelineTrackRef = useRef<HTMLDivElement | null>(null);
  const toastIdRef = useRef(1);

  const t = DICT[lang];

  const pushToast = useCallback(
    (title: string, tone: ToastMessage['tone'] = 'orange', detail?: string) => {
      const id = toastIdRef.current++;
      setToasts((prev) => [...prev.slice(-2), { id, title, detail, tone }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 3600);
    },
    []
  );

  // Persist to localStorage
  useEffect(() => {
    try {
      const payload: PersistedState = {
        lang,
        seed,
        players,
        categories,
        groups,
        unassignedByCategory,
        maxTimelineAge,
        boundaryMode,
        tournamentMeta,
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore quota errors in private browsing
    }
  }, [lang, seed, players, categories, groups, unassignedByCategory, maxTimelineAge, boundaryMode, tournamentMeta]);

  // Sync activeView & selectedGroupCategoryId with URL query params
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (activeView === 'groups') {
        params.set('view', 'groups');
        if (selectedGroupCategoryId && selectedGroupCategoryId !== 'all') {
          params.set('category', selectedGroupCategoryId);
        } else {
          params.delete('category');
        }
      } else if (activeView === 'settings' || activeView === 'bracket') {
        params.set('view', activeView);
        params.delete('category');
      } else {
        params.delete('view');
        params.delete('category');
      }
      const nextSearch = params.toString();
      const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
      window.history.replaceState(null, '', nextUrl);
    } catch {
      // Ignore history API errors
    }
  }, [activeView, selectedGroupCategoryId]);

  const handleSaveMeta = useCallback(
    (next: Pick<TournamentMeta, 'name' | 'location' | 'date'>) => {
      setTournamentMeta((prev) => ({ ...prev, ...next }));
      pushToast(lang === 'sk' ? 'Nastavenia turnaja uložené.' : 'Tournament settings saved.', 'emerald');
    },
    [lang, pushToast]
  );

  const handleToggleTournamentStatus = useCallback(() => {
    setTournamentMeta((prev) => {
      const nextStatus: TournamentMeta['status'] =
        prev.status === 'draft' ? 'live' : prev.status === 'live' ? 'done' : 'draft';
      pushToast(
        nextStatus === 'live'
          ? lang === 'sk'
            ? 'Turnaj je teraz spustený (Prebieha).'
            : 'Tournament is now live.'
          : nextStatus === 'done'
            ? lang === 'sk'
              ? 'Turnaj bol označený ako dokončený.'
              : 'Tournament marked as finished.'
            : lang === 'sk'
              ? 'Turnaj bol vrátený do konceptu.'
              : 'Tournament returned to draft.',
        nextStatus === 'live' ? 'orange' : 'emerald'
      );
      return { ...prev, status: nextStatus };
    });
  }, [lang, pushToast]);

  const handleRenameTable = useCallback(
    (id: string, name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      setTournamentMeta((prev) => ({
        ...prev,
        tables: prev.tables.map((tbl) => (tbl.id === id ? { ...tbl, name: trimmed } : tbl)),
      }));
      pushToast(lang === 'sk' ? `Stôl premenovaný na „${trimmed}“.` : `Table renamed to "${trimmed}".`, 'emerald');
    },
    [lang, pushToast]
  );

  const handleAddTable = useCallback(() => {
    setTournamentMeta((prev) => {
      const nextIdx = prev.tables.length + 1;
      return {
        ...prev,
        tables: [...prev.tables, { id: `t-${Date.now()}`, name: `Stol ${nextIdx}` }],
      };
    });
    pushToast(lang === 'sk' ? 'Nový stôl pridaný.' : 'Table added.', 'emerald');
  }, [lang, pushToast]);

  const handleDeleteTable = useCallback(
    (id: string) => {
      setTournamentMeta((prev) => ({
        ...prev,
        tables: prev.tables.filter((tbl) => tbl.id !== id),
      }));
      pushToast(lang === 'sk' ? 'Stôl odstránený.' : 'Table removed.', 'amber');
    },
    [lang, pushToast]
  );

  const handleExportJson = useCallback(() => {
    try {
      const payload = {
        tournamentMeta,
        categories,
        groups,
        players,
        exportedAt: new Date().toISOString(),
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `rally-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      pushToast(lang === 'sk' ? 'Export JSON stiahnutý.' : 'JSON export downloaded.', 'emerald');
    } catch {
      pushToast(lang === 'sk' ? 'Export zlyhal.' : 'Export failed.', 'rose');
    }
  }, [categories, groups, lang, players, pushToast, tournamentMeta]);

  const playersById = useMemo(() => {
    const map = new Map<number, Player>();
    for (const p of players) map.set(p.id, p);
    return map;
  }, [players]);

  // -------------------------------------------------------------------------
  // Derived Counts, Histogram, Gaps & Overlaps (Zero-Lag Memos)
  // -------------------------------------------------------------------------

  const poolStats = useMemo(() => {
    let men = 0;
    let women = 0;
    for (const p of players) {
      if (p.gender === 'M') men++;
      else women++;
    }
    return { total: players.length, men, women };
  }, [players]);

  // Per-player assignment array
  const playerAssignments = useMemo(() => {
    const map = new Map<number, Category[]>();
    let assignedCount = 0;
    let unassignedCount = 0;
    let overlapCount = 0;

    for (const p of players) {
      const matched = categories.filter((c) => playerMatchesCategory(p, c));
      map.set(p.id, matched);
      if (matched.length === 0) unassignedCount++;
      else {
        assignedCount++;
        if (matched.length > 1) overlapCount++;
      }
    }

    return { map, assignedCount, unassignedCount, overlapCount };
  }, [players, categories]);

  // Per-category counts and percentages
  const categoryStats = useMemo(() => {
    const stats = new Map<string, { count: number; pct: number; players: Player[] }>();
    for (const c of categories) {
      const matched = players.filter((p) => playerMatchesCategory(p, c));
      stats.set(c.id, {
        count: matched.length,
        pct: Math.round((matched.length / players.length) * 100),
        players: matched,
      });
    }
    return stats;
  }, [categories, players]);

  // Histogram data scoped to current genderFilter
  const histogram = useMemo(() => {
    const bins = Array.from({ length: maxTimelineAge + 1 }, (_, age) => ({
      age,
      count: 0,
      countM: 0,
      countF: 0,
      cumulative: 0,
    }));

    let scopedTotal = 0;
    for (const p of players) {
      if (genderFilter === 'M' && p.gender !== 'M') continue;
      if (genderFilter === 'F' && p.gender !== 'F') continue;
      scopedTotal++;
      const idx = Math.min(maxTimelineAge, Math.max(0, p.age));
      bins[idx].count++;
      if (p.gender === 'M') bins[idx].countM++;
      else bins[idx].countF++;
    }

    let running = 0;
    let maxBin = 1;
    for (let i = 0; i <= maxTimelineAge; i++) {
      running += bins[i].count;
      bins[i].cumulative = running;
      if (bins[i].count > maxBin) maxBin = bins[i].count;
    }

    // Smooth curve for sparkline overlay (window of 3)
    const smooth = bins.map((b, i) => {
      let sum = 0;
      let w = 0;
      for (let d = -2; d <= 2; d++) {
        const j = i + d;
        if (j >= 0 && j <= maxTimelineAge) {
          const weight = 3 - Math.abs(d);
          sum += bins[j].count * weight;
          w += weight;
        }
      }
      return sum / w;
    });
    const maxSmooth = Math.max(0.5, ...smooth);

    return { bins, maxBin, smooth, maxSmooth, scopedTotal };
  }, [players, maxTimelineAge, genderFilter]);

  // Gap & overlap segments along X-axis for visual warnings
  const coverageDiagnostics = useMemo(() => {
    const gaps: Array<{ lane: 'both' | 'M' | 'F'; start: number; end: number }> = [];
    const overlaps: Array<{ lane: 'both' | 'M' | 'F'; start: number; end: number }> = [];

    const checkLanes: Array<'M' | 'F'> =
      genderFilter === 'M' ? ['M'] : genderFilter === 'F' ? ['F'] : ['M', 'F'];

    const perAgeStatus = Array.from({ length: maxTimelineAge + 1 }, () => ({
      M: 0,
      F: 0,
    }));

    for (const c of categories) {
      const s = Math.max(0, c.minAge);
      const e = Math.min(maxTimelineAge, c.maxAge);
      for (let age = s; age <= e; age++) {
        if (c.gender === 'all' || c.gender === 'M') perAgeStatus[age].M++;
        if (c.gender === 'all' || c.gender === 'F') perAgeStatus[age].F++;
      }
    }

    const pushRun = (
      list: Array<{ lane: 'both' | 'M' | 'F'; start: number; end: number }>,
      lane: 'both' | 'M' | 'F',
      predicate: (age: number) => boolean
    ) => {
      let start: number | null = null;
      for (let a = 0; a <= maxTimelineAge; a++) {
        if (predicate(a)) {
          if (start === null) start = a;
        } else if (start !== null) {
          list.push({ lane, start, end: a - 1 });
          start = null;
        }
      }
      if (start !== null) list.push({ lane, start, end: maxTimelineAge });
    };

    if (checkLanes.length === 2 && genderFilter !== 'mixed') {
      pushRun(gaps, 'M', (a) => perAgeStatus[a].M === 0);
      pushRun(gaps, 'F', (a) => perAgeStatus[a].F === 0);
      pushRun(overlaps, 'M', (a) => perAgeStatus[a].M > 1);
      pushRun(overlaps, 'F', (a) => perAgeStatus[a].F > 1);
    } else if (genderFilter === 'M') {
      pushRun(gaps, 'both', (a) => perAgeStatus[a].M === 0);
      pushRun(overlaps, 'both', (a) => perAgeStatus[a].M > 1);
    } else if (genderFilter === 'F') {
      pushRun(gaps, 'both', (a) => perAgeStatus[a].F === 0);
      pushRun(overlaps, 'both', (a) => perAgeStatus[a].F > 1);
    }

    return { gaps, overlaps, perAgeStatus };
  }, [categories, maxTimelineAge, genderFilter]);

  // Filtered categories for timeline and card grid
  const visibleCategories = useMemo(() => {
    const filtered = categories.filter((c) => {
      if (genderFilter === 'all') return true;
      if (genderFilter === 'mixed') return c.gender === 'all';
      return c.gender === 'all' || c.gender === genderFilter;
    });
    return filtered.sort((a, b) => {
      if (a.minAge !== b.minAge) return a.minAge - b.minAge;
      const gOrder = { all: 0, M: 1, F: 2 };
      return gOrder[a.gender] - gOrder[b.gender];
    });
  }, [categories, genderFilter]);

  const useDualLanes = useMemo(() => {
    if (genderFilter !== 'all') return false;
    return categories.some((c) => c.gender === 'M' || c.gender === 'F');
  }, [categories, genderFilter]);

  // Filtered players for inspector drawer
  const inspectorPlayers = useMemo(() => {
    const q = inspectorSearch.trim().toLowerCase();
    const list = players.filter((p) => {
      if (inspectorGender !== 'all' && p.gender !== inspectorGender) return false;
      if (q && !p.name.toLowerCase().includes(q)) return false;
      const matched = playerAssignments.map.get(p.id) ?? [];
      if (inspectorStatus === 'assigned' && matched.length === 0) return false;
      if (inspectorStatus === 'unassigned' && matched.length > 0) return false;
      if (inspectorStatus === 'overlap' && matched.length <= 1) return false;
      return true;
    });

    return list.sort((a, b) => {
      if (inspectorSort === 'ageAsc') return a.age - b.age || a.name.localeCompare(b.name);
      if (inspectorSort === 'ageDesc') return b.age - a.age || a.name.localeCompare(b.name);
      return a.name.localeCompare(b.name);
    });
  }, [players, inspectorSearch, inspectorGender, inspectorStatus, inspectorSort, playerAssignments]);

  // -------------------------------------------------------------------------
  // Drag Pointer Handlers (Window-level smooth tracking)
  // -------------------------------------------------------------------------

  const startDrag = useCallback(
    (e: React.PointerEvent, category: Category, side: 'left' | 'right') => {
      e.preventDefault();
      e.stopPropagation();
      if (category.registrationLocked) {
        pushToast(
          lang === 'sk'
            ? `Kategória „${category.name}“ je zamknutá — vekové hranice nie je možné meniť.`
            : `Category "${category.name}" is locked — age bounds cannot be changed.`,
          'amber'
        );
        return;
      }
      const track = timelineTrackRef.current;
      if (!track) return;

      const rect = track.getBoundingClientRect();
      setHoverInfo(null);
      setDragState({
        categoryId: category.id,
        side,
        startX: e.clientX,
        containerWidth: rect.width,
        initialCategories: categories.map((c) => ({ ...c })),
        currentAge: side === 'left' ? category.minAge : category.maxAge,
      });
    },
    [categories, lang, pushToast]
  );

  useEffect(() => {
    if (!dragState) return;

    const onMove = (e: PointerEvent) => {
      const track = timelineTrackRef.current;
      if (!track) return;
      const rect = track.getBoundingClientRect();
      const pxPerAge = rect.width / (maxTimelineAge + 1);
      const rawAge = Math.floor((e.clientX - rect.left) / pxPerAge);
      const clampedAge = clamp(rawAge, 0, maxTimelineAge);

      if (boundaryMode === 'linked') {
        const next = applyLinkedEdgeChange(
          dragState.initialCategories,
          dragState.categoryId,
          dragState.side,
          clampedAge,
          maxTimelineAge
        );
        const updatedCat = next.find((c) => c.id === dragState.categoryId);
        setCategories(next);
        setDragState((prev) =>
          prev
            ? {
                ...prev,
                currentAge: updatedCat
                  ? prev.side === 'left'
                    ? updatedCat.minAge
                    : updatedCat.maxAge
                  : clampedAge,
              }
            : null
        );
      } else {
        setCategories(
          dragState.initialCategories.map((c) => {
            if (c.id !== dragState.categoryId) return c;
            if (dragState.side === 'left') {
              return { ...c, minAge: clamp(clampedAge, 0, c.maxAge) };
            }
            return { ...c, maxAge: clamp(clampedAge, c.minAge, maxTimelineAge) };
          })
        );
        setDragState((prev) =>
          prev
            ? {
                ...prev,
                currentAge:
                  dragState.side === 'left'
                    ? clamp(
                        clampedAge,
                        0,
                        dragState.initialCategories.find((x) => x.id === dragState.categoryId)
                          ?.maxAge ?? maxTimelineAge
                      )
                    : clamp(
                        clampedAge,
                        dragState.initialCategories.find((x) => x.id === dragState.categoryId)
                          ?.minAge ?? 0,
                        maxTimelineAge
                      ),
              }
            : null
        );
      }
    };

    const onUp = () => {
      setDragState(null);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'ew-resize';

    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
    };
  }, [dragState, boundaryMode, maxTimelineAge]);

  const handleTimelineHover = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (dragState) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const relX = clamp(e.clientX - rect.left, 0, rect.width - 1);
      const age = clamp(Math.floor((relX / rect.width) * (maxTimelineAge + 1)), 0, maxTimelineAge);
      const xPercent = ((age + 0.5) / (maxTimelineAge + 1)) * 100;
      setHoverInfo({ age, xPercent });
    },
    [dragState, maxTimelineAge]
  );

  // -------------------------------------------------------------------------
  // Category Actions
  // -------------------------------------------------------------------------

  const handleBoundaryInputChange = useCallback(
    (id: string, side: 'left' | 'right', value: string) => {
      const target = categories.find((c) => c.id === id);
      if (target?.registrationLocked) {
        pushToast(
          lang === 'sk'
            ? `Kategória „${target.name}“ je zamknutá.`
            : `Category "${target.name}" is locked.`,
          'amber'
        );
        return;
      }
      const parsed = parseInt(value, 10);
      if (Number.isNaN(parsed)) return;
      const clampedVal = clamp(parsed, 0, maxTimelineAge);
      setCategories((prev) => {
        if (boundaryMode === 'linked') {
          return applyLinkedEdgeChange(prev, id, side, clampedVal, maxTimelineAge);
        }
        return prev.map((c) => {
          if (c.id !== id) return c;
          if (side === 'left') return { ...c, minAge: Math.min(clampedVal, c.maxAge) };
          return { ...c, maxAge: Math.max(clampedVal, c.minAge) };
        });
      });
    },
    [boundaryMode, categories, lang, maxTimelineAge, pushToast]
  );

  const handleCreateCategory = (e: React.FormEvent) => {
    e.preventDefault();
    const minA = clamp(Math.min(newMin, newMax), 0, maxTimelineAge);
    const maxA = clamp(Math.max(newMin, newMax), 0, maxTimelineAge);
    const label =
      newName.trim() ||
      `${t.genders[newGender]} ${minA}–${maxA}`;

    const created: Category = {
      id: `cat-${Date.now()}`,
      name: label,
      minAge: minA,
      maxAge: maxA,
      gender: newGender,
      color: newColor,
      stage: 'registration',
      rules: createDefaultRules(),
      registrationLocked: false,
      lockedAt: null,
      snapshotPlayerIds: null,
      playoffGenerated: false,
    };

    // Switch to Free mode if creating over occupied range so the user immediately sees the overlap
    const hasOverlap = categories.some(
      (c) =>
        gendersCompatible(c.gender, created.gender) &&
        !(created.maxAge < c.minAge || created.minAge > c.maxAge)
    );
    if (hasOverlap && boundaryMode === 'linked') {
      setBoundaryMode('free');
    }

    setCategories((prev) => [...prev, created]);
    setNewName('');
    setFocusedCategoryId(created.id);
    pushToast(t.toastCreated(created.name), 'emerald');
  };

  const handleSplitCategory = (cat: Category) => {
    if (cat.registrationLocked) {
      pushToast(
        lang === 'sk'
          ? 'Zamknutú kategóriu nie je možné rozdeliť.'
          : 'Cannot split a locked category.',
        'amber'
      );
      return;
    }
    if (cat.minAge >= cat.maxAge) {
      pushToast(t.toastCannotSplit, 'amber');
      return;
    }
    const mid = Math.floor((cat.minAge + cat.maxAge) / 2);
    const nextColor =
      COLOR_PALETTE[(COLOR_PALETTE.indexOf(cat.color) + 2) % COLOR_PALETTE.length];

    const left: Category = {
      ...cat,
      name: `${cat.name} A`,
      maxAge: mid,
    };
    const right: Category = {
      ...cat,
      id: `cat-${Date.now()}`,
      name: `${cat.name} B`,
      minAge: mid + 1,
      color: nextColor,
      stage: 'registration',
      rules: { ...cat.rules },
      registrationLocked: false,
      lockedAt: null,
      snapshotPlayerIds: null,
      playoffGenerated: false,
    };

    setCategories((prev) => prev.flatMap((c) => (c.id === cat.id ? [left, right] : [c])));
    setGroups((prev) => prev.filter((g) => g.categoryId !== cat.id));
    pushToast(t.toastSplit(left.name, right.name), 'orange');
  };

  const findRightAgeNeighbor = useCallback(
    (cat: Category): Category | null => {
      return (
        categories.find(
          (c) =>
            c.id !== cat.id &&
            c.gender === cat.gender &&
            c.minAge === cat.maxAge + 1
        ) ?? null
      );
    },
    [categories]
  );

  const handleMergePair = useCallback(
    (catA: Category, catB: Category) => {
      if (catA.registrationLocked || catB.registrationLocked) {
        pushToast(
          lang === 'sk'
            ? 'Zamknutú kategóriu nie je možné zlúčiť.'
            : 'Cannot merge locked categories.',
          'amber'
        );
        return;
      }
      const left = catA.minAge <= catB.minAge ? catA : catB;
      const right = catA.minAge <= catB.minAge ? catB : catA;
      const mergedMin = Math.min(left.minAge, right.minAge);
      const mergedMax = Math.max(left.maxAge, right.maxAge);

      const baseLeft = left.name.replace(/\s+[AB]$/, '').trim();
      const baseRight = right.name.replace(/\s+[AB]$/, '').trim();
      let mergedName: string;
      if (baseLeft && baseLeft.toLowerCase() === baseRight.toLowerCase()) {
        mergedName = baseLeft;
      } else if (left.gender === 'M') {
        mergedName = `${t.filterMen} ${mergedMin}–${mergedMax}`;
      } else if (left.gender === 'F') {
        mergedName = `${t.filterWomen} ${mergedMin}–${mergedMax}`;
      } else {
        const joined = `${left.name} + ${right.name}`;
        mergedName = joined.length > 26 ? `${baseLeft} ${mergedMin}–${mergedMax}` : joined;
      }

      const merged: Category = {
        ...left,
        name: mergedName,
        minAge: mergedMin,
        maxAge: mergedMax,
      };

      setCategories((prev) =>
        prev.filter((c) => c.id !== right.id).map((c) => (c.id === left.id ? merged : c))
      );
      setGroups((prev) => prev.filter((g) => g.categoryId !== left.id && g.categoryId !== right.id));
      setFocusedCategoryId(merged.id);
      pushToast(t.toastMerged(merged.name), 'orange');
    },
    [lang, pushToast, t]
  );

  const handleMergeCategory = (cat: Category) => {
    const compatible = categories
      .filter((c) => c.id !== cat.id && c.gender === cat.gender)
      .sort((a, b) => {
        const distA = Math.min(Math.abs(a.minAge - cat.maxAge), Math.abs(cat.minAge - a.maxAge));
        const distB = Math.min(Math.abs(b.minAge - cat.maxAge), Math.abs(cat.minAge - b.maxAge));
        return distA - distB;
      });

    const neighbor = compatible[0];
    if (!neighbor) {
      pushToast(t.toastNoNeighbor, 'amber');
      return;
    }

    handleMergePair(cat, neighbor);
  };

  const findMergeGenderPartner = useCallback(
    (cat: Category): Category | null => {
      if (cat.gender === 'all') return null;
      const opp: CategoryGender = cat.gender === 'M' ? 'F' : 'M';
      const candidates = categories
        .filter((c) => c.id !== cat.id && c.gender === opp)
        .map((c) => {
          const overlapStart = Math.max(cat.minAge, c.minAge);
          const overlapEnd = Math.min(cat.maxAge, c.maxAge);
          const overlap = Math.max(0, overlapEnd - overlapStart + 1);
          const exact = cat.minAge === c.minAge && cat.maxAge === c.maxAge;
          const dist = Math.abs(cat.minAge - c.minAge) + Math.abs(cat.maxAge - c.maxAge);
          return { cat: c, overlap, exact, dist };
        })
        .filter((x) => x.overlap > 0);

      candidates.sort((a, b) => {
        if (a.exact !== b.exact) return a.exact ? -1 : 1;
        if (b.overlap !== a.overlap) return b.overlap - a.overlap;
        return a.dist - b.dist;
      });

      return candidates[0]?.cat ?? null;
    },
    [categories]
  );

  const handleSplitGender = (cat: Category) => {
    if (cat.registrationLocked) {
      pushToast(
        lang === 'sk'
          ? 'Zamknutú kategóriu nie je možné rozdeliť podľa pohlavia.'
          : 'Cannot split a locked category.',
        'amber'
      );
      return;
    }
    if (cat.gender !== 'all') return;
    const baseName = cat.name
      .replace(/\s*[·—-]\s*(Muži|Ženy|Men|Women)$/i, '')
      .replace(/\s*\((Spoločná|Mixed)\)$/i, '')
      .trim() || cat.name;

    const menCat: Category = {
      ...cat,
      name: `${baseName} · ${t.filterMen}`,
      gender: 'M',
      color: '#38bdf8',
    };
    const womenCat: Category = {
      ...cat,
      id: `cat-${Date.now()}`,
      name: `${baseName} · ${t.filterWomen}`,
      gender: 'F',
      color: '#fb7185',
      stage: 'registration',
      rules: { ...cat.rules },
      registrationLocked: false,
      lockedAt: null,
      snapshotPlayerIds: null,
      playoffGenerated: false,
    };

    setCategories((prev) => prev.flatMap((c) => (c.id === cat.id ? [menCat, womenCat] : [c])));
    setGroups((prev) => prev.filter((g) => g.categoryId !== cat.id));
    pushToast(t.toastSplitGender(menCat.name, womenCat.name), 'orange');
  };

  const handleMergeGender = (cat: Category) => {
    const partner = findMergeGenderPartner(cat);
    if (!partner) {
      pushToast(t.toastNoGenderPartner, 'amber');
      return;
    }
    if (cat.registrationLocked || partner.registrationLocked) {
      pushToast(
        lang === 'sk'
          ? 'Zamknutú kategóriu nie je možné zlúčiť.'
          : 'Cannot merge locked categories.',
        'amber'
      );
      return;
    }

    const mergedMin = Math.min(cat.minAge, partner.minAge);
    const mergedMax = Math.max(cat.maxAge, partner.maxAge);

    const stripGender = (n: string) =>
      n
        .replace(/\s*[·—-]\s*(Muži|Ženy|Men|Women)$/i, '')
        .replace(/^(Muži|Ženy|Men|Women)\s*/i, '')
        .trim();

    const baseA = stripGender(cat.name);
    const baseB = stripGender(partner.name);

    let mergedName: string;
    if (baseA && baseA.toLowerCase() === baseB.toLowerCase()) {
      mergedName = /^\d/.test(baseA) ? `${t.mixedWord} ${baseA}` : baseA;
    } else {
      mergedName = `${t.mixedWord} ${mergedMin}–${mergedMax}`;
    }

    const merged: Category = {
      ...cat,
      name: mergedName,
      minAge: mergedMin,
      maxAge: mergedMax,
      gender: 'all',
      color: cat.color === '#38bdf8' || cat.color === '#fb7185' ? '#f97316' : cat.color,
    };

    setCategories((prev) =>
      prev.filter((c) => c.id !== partner.id).map((c) => (c.id === cat.id ? merged : c))
    );
    setGroups((prev) => prev.filter((g) => g.categoryId !== cat.id && g.categoryId !== partner.id));
    pushToast(t.toastMergedGender(merged.name), 'emerald');
  };

  const handleDeleteCategory = (cat: Category) => {
    setCategories((prev) => prev.filter((c) => c.id !== cat.id));
    setGroups((prev) => prev.filter((g) => g.categoryId !== cat.id));
    setUnassignedByCategory((prev) => {
      if (!(cat.id in prev)) return prev;
      const next = { ...prev };
      delete next[cat.id];
      return next;
    });
    setConfirmDeleteId(null);
    if (launchPreviewId === cat.id) setLaunchPreviewId(null);
    if (selectedGroupCategoryId === cat.id) setSelectedGroupCategoryId('all');
    pushToast(t.toastDeleted(cat.name), 'rose');
  };

  const handleCreateDivisionInGap = useCallback(
    (start: number, end: number, lane: 'both' | 'M' | 'F') => {
      const gender: CategoryGender =
        lane === 'M'
          ? 'M'
          : lane === 'F'
            ? 'F'
            : genderFilter === 'M'
              ? 'M'
              : genderFilter === 'F'
                ? 'F'
                : 'all';

      const color =
        gender === 'M'
          ? '#38bdf8'
          : gender === 'F'
            ? '#fb7185'
            : COLOR_PALETTE[categories.length % COLOR_PALETTE.length];

      const basePrefix =
        gender === 'M'
          ? t.filterMen
          : gender === 'F'
            ? t.filterWomen
            : t.newDivisionLabel;

      const created: Category = {
        id: `cat-${Date.now()}`,
        name: `${basePrefix} ${start}–${end}`,
        minAge: start,
        maxAge: end,
        gender,
        color,
        stage: 'registration',
        rules: createDefaultRules(),
        registrationLocked: false,
        lockedAt: null,
        snapshotPlayerIds: null,
        playoffGenerated: false,
      };

      setCategories((prev) => [...prev, created]);
      setFocusedCategoryId(created.id);
      pushToast(t.toastDivisionCreated(created.name), 'emerald');
    },
    [categories.length, genderFilter, pushToast, t]
  );

  const handleEmptyTrackClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (dragState) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const relX = clamp(e.clientX - rect.left, 0, rect.width - 1);
      const relY = clamp(e.clientY - rect.top, 0, rect.height - 1);
      const clickedAge = clamp(
        Math.floor((relX / rect.width) * (maxTimelineAge + 1)),
        0,
        maxTimelineAge
      );

      let lane: 'both' | 'M' | 'F' = 'both';
      if (useDualLanes) {
        lane = relY < rect.height / 2 ? 'M' : 'F';
      } else if (genderFilter === 'M') {
        lane = 'M';
      } else if (genderFilter === 'F') {
        lane = 'F';
      }

      const isOccupied = (age: number) => {
        if (genderFilter === 'mixed') {
          return categories.some((c) => c.gender === 'all' && age >= c.minAge && age <= c.maxAge);
        }
        const checkM = lane === 'M' || lane === 'both';
        const checkF = lane === 'F' || lane === 'both';
        return categories.some((c) => {
          if (age < c.minAge || age > c.maxAge) return false;
          if (c.gender === 'all') return true;
          if (checkM && c.gender === 'M') return true;
          if (checkF && c.gender === 'F') return true;
          return false;
        });
      };

      if (isOccupied(clickedAge)) return;

      let start = clickedAge;
      while (start > 0 && !isOccupied(start - 1)) start--;
      let end = clickedAge;
      while (end < maxTimelineAge && !isOccupied(end + 1)) end++;

      // If creating in mixed mode or completely blank track, check lane cleanly
      const targetLane: 'both' | 'M' | 'F' =
        genderFilter === 'mixed' ? 'both' : lane;
      handleCreateDivisionInGap(start, end, targetLane);
    },
    [categories, dragState, genderFilter, handleCreateDivisionInGap, maxTimelineAge, useDualLanes]
  );

  const handleFixGaps = () => {
    setCategories((prev) => {
      const next = prev.map((c) => ({ ...c }));
      const lanes: Array<CategoryGender[]> = [
        ['M', 'all'],
        ['F', 'all'],
      ];

      // Expand contiguous compatible categories outward to cover [0, maxTimelineAge]
      for (const laneGroup of lanes) {
        const subset = next
          .filter((c) => laneGroup.includes(c.gender))
          .sort((a, b) => a.minAge - b.minAge);
        if (subset.length === 0) continue;

        subset[0].minAge = 0;
        for (let i = 0; i < subset.length - 1; i++) {
          const curr = subset[i];
          const nxt = subset[i + 1];
          if (curr.maxAge + 1 < nxt.minAge) {
            curr.maxAge = nxt.minAge - 1;
          } else if (curr.maxAge >= nxt.minAge) {
            curr.maxAge = Math.max(curr.minAge, nxt.minAge - 1);
            nxt.minAge = curr.maxAge + 1;
          }
        }
        subset[subset.length - 1].maxAge = maxTimelineAge;
      }
      return next;
    });
    setBoundaryMode('linked');
    pushToast(t.toastGapsFixed, 'emerald');
  };

  const handleShuffle = () => {
    const nextSeed = seed + 1;
    setSeed(nextSeed);
    const nextPlayers = generatePlayers(nextSeed);
    setPlayers(nextPlayers);
    const nextSeeded = seedInitialGroups(categories, nextPlayers, lang);
    setGroups(nextSeeded.groups);
    setUnassignedByCategory(nextSeeded.unassigned);
    pushToast(t.toastShuffled, 'orange');
  };

  const handleReset = () => {
    const defaultPlayers = generatePlayers(1);
    const defaultCats = getDefaultCategories(lang);
    const defaultSeeded = seedInitialGroups(defaultCats, defaultPlayers, lang);
    setSeed(1);
    setPlayers(defaultPlayers);
    setCategories(defaultCats);
    setGroups(defaultSeeded.groups);
    setUnassignedByCategory(defaultSeeded.unassigned);
    setMaxTimelineAge(100);
    setBoundaryMode('linked');
    setGenderFilter('all');
    setSelectedGroupCategoryId('all');
    setActiveView('categories');
    pushToast(t.toastReset, 'emerald');
  };

  const handleToggleLang = (nextLang: Lang) => {
    if (nextLang === lang) return;
    setLang(nextLang);
    // Keep user's custom bounds, only swap default untouched category titles cleanly
    const fromDict = getDefaultCategories(lang);
    const toDict = getDefaultCategories(nextLang);
    setCategories((prev) =>
      prev.map((c) => {
        const matchIdx = fromDict.findIndex((d) => d.id === c.id && d.name === c.name);
        return matchIdx >= 0 ? { ...c, name: toDict[matchIdx].name } : c;
      })
    );
  };

  const handleUpdatePlayerAge = (playerId: number, age: number) => {
    const valid = clamp(Math.round(age), 0, 120);
    setPlayers((prev) => prev.map((p) => (p.id === playerId ? { ...p, age: valid } : p)));
  };

  const handleCommitRename = (catId: string) => {
    const trimmed = editingNameValue.trim();
    if (trimmed) {
      setCategories((prev) => prev.map((c) => (c.id === catId ? { ...c, name: trimmed } : c)));
    }
    setEditingNameId(null);
  };

  // -------------------------------------------------------------------------
  // Atomic Tournament Rules, Start/Lock & Group Actions
  // -------------------------------------------------------------------------

  const getActivePlayersForCategory = useCallback(
    (cat: Category): Player[] => {
      if (cat.registrationLocked && cat.snapshotPlayerIds) {
        const snap = new Set(cat.snapshotPlayerIds);
        return players.filter((p) => snap.has(p.id));
      }
      return players.filter((p) => playerMatchesCategory(p, cat));
    },
    [players]
  );

  const handleSaveRules = useCallback(
    (categoryId: string, rules: CategoryRules) => {
      const cat = categories.find((c) => c.id === categoryId);
      if (!cat) return;

      setCategories((prev) =>
        prev.map((c) => (c.id === categoryId ? { ...c, rules } : c))
      );

      const catGroups = groups.filter((g) => g.categoryId === categoryId);
      if (catGroups.length > 0) {
        const plan = computeGroupPlan(rules, getActivePlayersForCategory(cat).length, lang);
        const mismatch = catGroups.length !== plan.groupCount;
        if (mismatch) {
          pushToast(
            lang === 'sk'
              ? `Pravidlá uložené pre „${cat.name}“. Existujúce skupiny sa líšia od nového plánu (${plan.groupCount} sk.).`
              : `Rules saved for "${cat.name}". Existing groups differ from new plan (${plan.groupCount} gr.).`,
            'amber'
          );
          return;
        }
      }

      pushToast(
        lang === 'sk'
          ? `Pravidlá uložené pre „${cat.name}“`
          : `Rules saved for "${cat.name}"`,
        'emerald'
      );
    },
    [categories, getActivePlayersForCategory, groups, lang, pushToast]
  );

  const handleGenerateGroups = useCallback(
    (categoryId: string) => {
      const cat = categories.find((c) => c.id === categoryId);
      if (!cat) return;

      const existingCatGroups = groups.filter((g) => g.categoryId === categoryId);
      const recordedCount = countCategoryRecordedMatches(existingCatGroups);
      if (cat.registrationLocked && recordedCount > 0) {
        pushToast(
          lang === 'sk'
            ? `V kategórii „${cat.name}“ sú už zapísané výsledky (${recordedCount}). Prelosovanie je zablokované.`
            : `Category "${cat.name}" already has ${recordedCount} recorded match(es). Redraw is blocked.`,
          'amber'
        );
        return;
      }

      const active = getActivePlayersForCategory(cat);
      const res = buildGroupsForCategory(cat, active, existingCatGroups, seed + Date.now() % 97, lang);

      setGroups((prev) => [
        ...prev.filter((g) => g.categoryId !== categoryId),
        ...res.groups,
      ]);
      setUnassignedByCategory((prev) => {
        const next = { ...prev };
        if (res.unassignedPlayerIds.length > 0) next[categoryId] = res.unassignedPlayerIds;
        else delete next[categoryId];
        return next;
      });

      if (res.warnings.length > 0) {
        pushToast(
          lang === 'sk'
            ? `Skupiny aktualizované (${res.groups.length}) · ${res.warnings[0]}`
            : `Groups updated (${res.groups.length}) · ${res.warnings[0]}`,
          'amber'
        );
      } else {
        pushToast(
          lang === 'sk'
            ? `Rozdelené do ${res.groups.length} skupín pre „${cat.name}“`
            : `Assigned ${res.groups.length} groups for "${cat.name}"`,
          'emerald'
        );
      }
    },
    [categories, getActivePlayersForCategory, groups, lang, pushToast, seed]
  );

  const handleStartCategory = useCallback(
    (categoryId: string) => {
      const cat = categories.find((c) => c.id === categoryId);
      if (!cat) return;

      const active = players.filter((p) => playerMatchesCategory(p, cat));
      const snapshotIds = active.map((p) => p.id);
      const lockedAt = new Date().toISOString();
      const existingCatGroups = groups.filter((g) => g.categoryId === categoryId);

      const hasRecordedMatches = countCategoryRecordedMatches(existingCatGroups) > 0;
      const shouldRegenerate =
        existingCatGroups.length === 0 || (!hasRecordedMatches && Array.isArray(cat.seedOrder) && cat.seedOrder.length > 0);

      // Update or generate groups atomically
      if (shouldRegenerate) {
        const res = buildGroupsForCategory(cat, active, existingCatGroups, seed, lang);
        setGroups((prev) => [
          ...prev.filter((g) => g.categoryId !== categoryId),
          ...res.groups,
        ]);
        setUnassignedByCategory((prev) => {
          const next = { ...prev };
          if (res.unassignedPlayerIds.length > 0) next[categoryId] = res.unassignedPlayerIds;
          else delete next[categoryId];
          return next;
        });
      } else {
        // Validate existing preview groups & lock any that already have started matches
        setGroups((prev) =>
          prev.map((g) => {
            if (g.categoryId !== categoryId) return g;
            const started = hasGroupStartedMatches(g);
            return started ? { ...g, isLocked: true } : g;
          })
        );
      }

      const nextStage: CategoryStage = active.length > 0 ? 'groups' : 'started';
      setCategories((prev) =>
        prev.map((c) =>
          c.id === categoryId
            ? {
                ...c,
                registrationLocked: true,
                lockedAt,
                snapshotPlayerIds: snapshotIds,
                stage: nextStage,
              }
            : c
        )
      );

      setLaunchPreviewId(null);
      setSelectedGroupCategoryId(categoryId);
      setActiveView('groups');

      pushToast(
        lang === 'sk'
          ? `Kategória „${cat.name}“ spustená a registrácia zamknutá (${active.length} hráčov).`
          : `Category "${cat.name}" started and registration locked (${active.length} players).`,
        active.length > 0 ? 'emerald' : 'amber'
      );
    },
    [categories, groups, lang, players, pushToast, seed]
  );

  const handleUpdateSeedOrder = useCallback(
    (categoryId: string, nextOrder: number[]) => {
      setCategories((prev) =>
        prev.map((c) => (c.id === categoryId ? { ...c, seedOrder: nextOrder } : c))
      );
      // If unstarted preview groups already exist for this category, sync their seeds immediately
      const cat = categories.find((c) => c.id === categoryId);
      if (!cat) return;
      const existingCatGroups = groups.filter((g) => g.categoryId === categoryId);
      if (existingCatGroups.length > 0 && countCategoryRecordedMatches(existingCatGroups) === 0) {
        const active = players.filter((p) => playerMatchesCategory(p, cat));
        const res = buildGroupsForCategory({ ...cat, seedOrder: nextOrder }, active, existingCatGroups, seed, lang);
        setGroups((prev) => [...prev.filter((g) => g.categoryId !== categoryId), ...res.groups]);
        setUnassignedByCategory((prev) => {
          const next = { ...prev };
          if (res.unassignedPlayerIds.length > 0) next[categoryId] = res.unassignedPlayerIds;
          else delete next[categoryId];
          return next;
        });
      }
    },
    [categories, groups, lang, players, seed]
  );

  const handleToggleSeed = useCallback(
    (categoryId: string, playerId: number) => {
      const cat = categories.find((c) => c.id === categoryId);
      if (!cat) return;
      const activeIds = new Set(
        players.filter((p) => playerMatchesCategory(p, cat)).map((p) => p.id)
      );
      const current = (cat.seedOrder ?? []).filter(
        (id, i, arr) => activeIds.has(id) && arr.indexOf(id) === i
      );
      const next = current.includes(playerId)
        ? current.filter((id) => id !== playerId)
        : [...current, playerId];
      handleUpdateSeedOrder(categoryId, next);
    },
    [categories, handleUpdateSeedOrder, players]
  );

  const handleMoveSeed = useCallback(
    (categoryId: string, playerId: number, direction: 'up' | 'down') => {
      const cat = categories.find((c) => c.id === categoryId);
      if (!cat) return;
      const activeIds = new Set(
        players.filter((p) => playerMatchesCategory(p, cat)).map((p) => p.id)
      );
      const ordered = (cat.seedOrder ?? []).filter(
        (id, i, arr) => activeIds.has(id) && arr.indexOf(id) === i
      );
      const idx = ordered.indexOf(playerId);
      if (idx < 0) return;
      const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= ordered.length) return;
      [ordered[idx], ordered[targetIdx]] = [ordered[targetIdx], ordered[idx]];
      handleUpdateSeedOrder(categoryId, ordered);
    },
    [categories, handleUpdateSeedOrder, players]
  );

  const handleReorderSeed = useCallback(
    (categoryId: string, fromPlayerId: number, toPlayerId: number) => {
      if (fromPlayerId === toPlayerId) return;
      const cat = categories.find((c) => c.id === categoryId);
      if (!cat) return;
      const activeIds = new Set(
        players.filter((p) => playerMatchesCategory(p, cat)).map((p) => p.id)
      );
      const ordered = (cat.seedOrder ?? []).filter(
        (id, i, arr) => activeIds.has(id) && arr.indexOf(id) === i
      );
      const fromIdx = ordered.indexOf(fromPlayerId);
      const toIdx = ordered.indexOf(toPlayerId);
      if (fromIdx < 0 || toIdx < 0) return;
      const [moved] = ordered.splice(fromIdx, 1);
      ordered.splice(toIdx, 0, moved);
      handleUpdateSeedOrder(categoryId, ordered);
    },
    [categories, handleUpdateSeedOrder, players]
  );

  const handleResetSeedOrder = useCallback(
    (categoryId: string) => {
      setCategories((prev) =>
        prev.map((c) => (c.id === categoryId ? { ...c, seedOrder: undefined } : c))
      );
      const cat = categories.find((c) => c.id === categoryId);
      if (!cat) return;
      const existingCatGroups = groups.filter((g) => g.categoryId === categoryId);
      if (existingCatGroups.length > 0 && countCategoryRecordedMatches(existingCatGroups) === 0) {
        const active = players.filter((p) => playerMatchesCategory(p, cat));
        const res = buildGroupsForCategory({ ...cat, seedOrder: undefined }, active, existingCatGroups, seed, lang);
        setGroups((prev) => [...prev.filter((g) => g.categoryId !== categoryId), ...res.groups]);
      }
    },
    [categories, groups, lang, players, seed]
  );

  const handleConfirmReopen = useCallback(
    (categoryId: string, resetGroups: boolean) => {
      const cat = categories.find((c) => c.id === categoryId);
      if (!cat) return;

      setCategories((prev) =>
        prev.map((c) =>
          c.id === categoryId
            ? {
                ...c,
                registrationLocked: false,
                lockedAt: null,
                snapshotPlayerIds: null,
                playoffGenerated: false,
                stage: 'registration',
              }
            : c
        )
      );

      if (resetGroups) {
        setGroups((prev) => prev.filter((g) => g.categoryId !== categoryId));
        setUnassignedByCategory((prev) => {
          if (!(categoryId in prev)) return prev;
          const next = { ...prev };
          delete next[categoryId];
          return next;
        });
      } else {
        setGroups((prev) =>
          prev.map((g) => (g.categoryId === categoryId ? { ...g, isLocked: false } : g))
        );
      }

      setReopenOverrideCategoryId(null);
      pushToast(
        lang === 'sk'
          ? `Registrácia pre „${cat.name}“ bola odomknutá${resetGroups ? ' a skupiny resetované' : ''}.`
          : `Registration unlocked for "${cat.name}"${resetGroups ? ' and groups reset' : ''}.`,
        'orange'
      );
    },
    [categories, lang, pushToast]
  );

  const handleRequestReopen = useCallback(
    (categoryId: string) => {
      const cat = categories.find((c) => c.id === categoryId);
      if (!cat) return;
      const catGroups = groups.filter((g) => g.categoryId === categoryId);
      const check = canReopenRegistration(cat, catGroups, lang);
      if (check.needsOverride) {
        setReopenOverrideCategoryId(categoryId);
        return;
      }
      handleConfirmReopen(categoryId, false);
    },
    [categories, groups, handleConfirmReopen, lang]
  );

  const handleToggleGroupPin = useCallback((groupId: string) => {
    setGroups((prev) =>
      prev.map((g) => (g.id === groupId ? { ...g, isPinned: !g.isPinned } : g))
    );
  }, []);

  const handleTogglePlayerPin = useCallback((groupId: string, playerId: number) => {
    setGroups((prev) =>
      prev.map((g) =>
        g.id === groupId
          ? {
              ...g,
              players: g.players.map((p) =>
                p.playerId === playerId ? { ...p, pinned: !p.pinned } : p
              ),
            }
          : g
      )
    );
  }, []);

  const handleMovePlayer = useCallback(
    (fromGroupId: string, playerId: number, toGroupId: string) => {
      if (fromGroupId === toGroupId) return;
      setGroups((prev) => {
        const src = prev.find((g) => g.id === fromGroupId);
        const dst = prev.find((g) => g.id === toGroupId);
        if (!src || !dst || src.categoryId !== dst.categoryId) return prev;
        if (src.isLocked || dst.isLocked || hasGroupStartedMatches(src) || hasGroupStartedMatches(dst)) {
          return prev;
        }
        const slot = src.players.find((p) => p.playerId === playerId);
        if (!slot) return prev;

        const nextSrcPlayers = src.players.filter((p) => p.playerId !== playerId);
        const nextDstPlayers = [...dst.players, { ...slot, preAssigned: true }];

        return prev.map((g) => {
          if (g.id === fromGroupId) {
            return {
              ...g,
              players: nextSrcPlayers,
              matches: generateBergerSchedule(nextSrcPlayers, g.id),
            };
          }
          if (g.id === toGroupId) {
            return {
              ...g,
              players: nextDstPlayers,
              matches: generateBergerSchedule(nextDstPlayers, g.id),
            };
          }
          return g;
        });
      });
      pushToast(
        lang === 'sk' ? 'Hráč bol presunutý do druhej skupiny' : 'Player moved to target group',
        'emerald'
      );
    },
    [lang, pushToast]
  );

  const handleSwapPlayers = useCallback(
    (fromGroupId: string, playerAId: number, toGroupId: string, playerBId: number) => {
      if (fromGroupId === toGroupId) return;
      setGroups((prev) => {
        const src = prev.find((g) => g.id === fromGroupId);
        const dst = prev.find((g) => g.id === toGroupId);
        if (!src || !dst || src.categoryId !== dst.categoryId) return prev;
        if (src.isLocked || dst.isLocked || hasGroupStartedMatches(src) || hasGroupStartedMatches(dst)) {
          return prev;
        }
        const slotA = src.players.find((p) => p.playerId === playerAId);
        const slotB = dst.players.find((p) => p.playerId === playerBId);
        if (!slotA || !slotB) return prev;

        const nextSrcPlayers = src.players.map((p) =>
          p.playerId === playerAId ? { ...slotB, preAssigned: true } : p
        );
        const nextDstPlayers = dst.players.map((p) =>
          p.playerId === playerBId ? { ...slotA, preAssigned: true } : p
        );

        return prev.map((g) => {
          if (g.id === fromGroupId) {
            return {
              ...g,
              players: nextSrcPlayers,
              matches: generateBergerSchedule(nextSrcPlayers, g.id),
            };
          }
          if (g.id === toGroupId) {
            return {
              ...g,
              players: nextDstPlayers,
              matches: generateBergerSchedule(nextDstPlayers, g.id),
            };
          }
          return g;
        });
      });
      pushToast(
        lang === 'sk' ? 'Hráči boli vzájomne vymenení' : 'Players swapped between groups',
        'emerald'
      );
    },
    [lang, pushToast]
  );

  const handleRecordMatch = useCallback(
    (groupId: string, matchId: string, homeScore: number | null, awayScore: number | null) => {
      setGroups((prev) =>
        prev.map((g) => {
          if (g.id !== groupId) return g;
          const nextMatches = g.matches.map((m) =>
            m.id === matchId
              ? {
                  ...m,
                  homeScore,
                  awayScore,
                  status: (homeScore !== null && awayScore !== null
                    ? 'completed'
                    : 'scheduled') as 'completed' | 'scheduled',
                }
              : m
          );
          const anyCompleted = nextMatches.some((m) => m.status === 'completed');
          return { ...g, matches: nextMatches, isLocked: anyCompleted ? true : g.isLocked };
        })
      );
    },
    []
  );

  const handleSimulateGroupMatches = useCallback(
    (groupId: string) => {
      setGroups((prev) =>
        prev.map((g) => {
          if (g.id !== groupId) return g;
          const nextMatches = g.matches.map((m, idx) =>
            m.status === 'completed'
              ? m
              : {
                  ...m,
                  homeScore: idx % 3 === 0 ? 0 : 2,
                  awayScore: idx % 3 === 0 ? 2 : idx % 2 === 0 ? 1 : 0,
                  status: 'completed' as const,
                }
          );
          return { ...g, matches: nextMatches, isLocked: true };
        })
      );
      pushToast(
        lang === 'sk' ? 'Výsledky skupiny boli doplnené' : 'Group match scores completed',
        'emerald'
      );
    },
    [lang, pushToast]
  );

  const handleGeneratePlayoff = useCallback(
    (categoryId: string) => {
      const cat = categories.find((c) => c.id === categoryId);
      if (!cat) return;
      setCategories((prev) =>
        prev.map((c) =>
          c.id === categoryId ? { ...c, playoffGenerated: true, stage: 'playoff' } : c
        )
      );
      pushToast(
        lang === 'sk'
          ? `Play-off pavúk vygenerovaný pre „${cat.name}“`
          : `Play-off bracket generated for "${cat.name}"`,
        'emerald'
      );
    },
    [categories, lang, pushToast]
  );

  const handleRefreshGroups = useCallback(
    (categoryId: string) => {
      if (categoryId === 'all') {
        pushToast(
          lang === 'sk' ? 'Prehľad všetkých skupín je aktuálny' : 'All groups view refreshed',
          'orange'
        );
        return;
      }
      const cat = categories.find((c) => c.id === categoryId);
      pushToast(
        lang === 'sk'
          ? `Skupiny pre „${cat?.name ?? categoryId}“ obnovené`
          : `Groups refreshed for "${cat?.name ?? categoryId}"`,
        'orange'
      );
    },
    [categories, lang, pushToast]
  );

  const scrollToCategoryCard = (catId: string) => {
    setActiveView('categories');
    setFocusedCategoryId(catId);
    window.setTimeout(() => {
      const el = document.getElementById(`card-${catId}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 40);
    window.setTimeout(() => {
      setFocusedCategoryId((curr) => (curr === catId ? null : curr));
    }, 1800);
  };

  // X-axis tick generation
  const ticks = useMemo(() => {
    const step = maxTimelineAge <= 60 ? 5 : 10;
    const arr: number[] = [];
    for (let a = 0; a <= maxTimelineAge; a += step) arr.push(a);
    if (arr[arr.length - 1] !== maxTimelineAge) arr.push(maxTimelineAge);
    return arr;
  }, [maxTimelineAge]);

  // Smooth sparkline SVG path
  const sparklinePath = useMemo(() => {
    const n = histogram.smooth.length;
    if (n === 0) return '';
    const points = histogram.smooth.map((v, i) => {
      const x = ((i + 0.5) / n) * 1000;
      const y = 100 - (v / histogram.maxSmooth) * 78;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    return `M ${points.join(' L ')}`;
  }, [histogram]);

  const sparklineArea = useMemo(() => {
    if (!sparklinePath) return '';
    const n = histogram.smooth.length;
    const startX = (0.5 / n) * 1000;
    const endX = ((n - 0.5) / n) * 1000;
    return `${sparklinePath} L ${endX.toFixed(1)},100 L ${startX.toFixed(1)},100 Z`;
  }, [sparklinePath, histogram.smooth.length]);

  const createPreviewCount = useMemo(() => {
    const lo = Math.min(newMin, newMax);
    const hi = Math.max(newMin, newMax);
    return players.filter(
      (p) => p.age >= lo && p.age <= hi && (newGender === 'all' || p.gender === newGender)
    ).length;
  }, [players, newMin, newMax, newGender]);

  const launchPreviewCategory = useMemo(
    () => categories.find((c) => c.id === launchPreviewId) ?? null,
    [categories, launchPreviewId]
  );

  // Close drawers/modals on Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileSidebarOpen(false);
        setShowInspector(false);
        setLaunchPreviewId(null);
        setEditingNameId(null);
        setConfirmDeleteId(null);
        setRulesModalCategoryId(null);
        setReopenOverrideCategoryId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------

  const hoveredBin = hoverInfo ? histogram.bins[hoverInfo.age] : null;
  const hoveredCats = hoverInfo
    ? categories.filter((c) => {
        if (hoverInfo.age < c.minAge || hoverInfo.age > c.maxAge) return false;
        if (genderFilter === 'M') return c.gender === 'all' || c.gender === 'M';
        if (genderFilter === 'F') return c.gender === 'all' || c.gender === 'F';
        if (genderFilter === 'mixed') return c.gender === 'all';
        return true;
      })
    : [];

  const tournamentStatusLabel =
    tournamentMeta.status === 'live'
      ? lang === 'sk'
        ? 'Prebieha'
        : 'Live'
      : tournamentMeta.status === 'done'
        ? lang === 'sk'
          ? 'Dokončený'
          : 'Finished'
        : lang === 'sk'
          ? 'Koncept'
          : 'Draft';

  const navigateTo = (view: AppView) => {
    setActiveView(view);
    setMobileSidebarOpen(false);
  };

  const sidebarContent = (
    <div className="flex h-full flex-col px-3 py-4">
      <button
        type="button"
        onClick={() => {
          setMobileSidebarOpen(false);
          pushToast(
            lang === 'sk'
              ? 'Aktuálne je otvorený hlavný turnaj.'
              : 'Showing the active tournament.',
            'orange'
          );
        }}
        className="mb-4 flex items-center gap-2 px-2 py-1 text-left text-xs font-medium text-[#8b90a3] transition-colors hover:text-white"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        <span>{lang === 'sk' ? 'Všetky turnaje' : 'All tournaments'}</span>
      </button>

      {/* Selected Tournament Card */}
      <div className="mb-5 rounded-xl border border-[#232634] bg-[#0f1117] p-3.5">
        <div className="font-mono text-[9.5px] font-semibold uppercase tracking-[0.14em] text-[#7c8194]">
          {lang === 'sk' ? 'VYBRANÝ TURNAJ' : 'SELECTED TOURNAMENT'}
        </div>
        <div className="mt-1.5 font-['Archivo'] text-[13.5px] font-bold leading-snug text-white">
          {tournamentMeta.name}
        </div>
        <div className="mt-2 text-[11px] font-medium text-[#d4d7e3]">
          {lang === 'sk' ? 'Stav turnaja' : 'Status'}: {tournamentStatusLabel}
        </div>
        <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-[#7c8194]">
          <MapPin className="h-3 w-3 shrink-0 text-[#ff6b1a]" />
          <span className="truncate">{tournamentMeta.location || '—'}</span>
        </div>
      </div>

      {/* Primary Navigation */}
      <nav className="space-y-1">
        {[
          {
            id: 'settings',
            label: lang === 'sk' ? 'Nastavenie' : 'Settings',
            icon: Settings,
            active: activeView === 'settings',
            onClick: () => navigateTo('settings'),
          },
          {
            id: 'categories',
            label: t.navCategories,
            icon: Braces,
            active: activeView === 'categories',
            onClick: () => navigateTo('categories'),
          },
          {
            id: 'players',
            label: t.navPlayers,
            icon: Users,
            active: showInspector,
            badge: poolStats.total,
            onClick: () => {
              setMobileSidebarOpen(false);
              setShowInspector(true);
            },
          },
          {
            id: 'groups',
            label: lang === 'sk' ? 'Skupiny' : 'Groups',
            icon: LayoutGrid,
            active: activeView === 'groups',
            badge: groups.length > 0 ? groups.length : undefined,
            onClick: () => navigateTo('groups'),
          },
          {
            id: 'bracket',
            label: lang === 'sk' ? 'Pavúk' : 'Bracket',
            icon: Trophy,
            active: activeView === 'bracket',
            onClick: () => navigateTo('bracket'),
          },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-[13px] font-medium transition-colors ${
                item.active
                  ? 'border-[#ff6b1a]/45 bg-[#ff6b1a]/10 text-[#ff8a4c]'
                  : 'border-transparent text-[#8b90a3] hover:bg-[#141720] hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5 truncate">
                <Icon
                  className={`h-4 w-4 shrink-0 ${item.active ? 'text-[#ff6b1a]' : 'text-[#7c8194]'}`}
                />
                <span className="truncate">{item.label}</span>
              </span>
              {typeof item.badge === 'number' && (
                <span
                  className={`ml-2 font-mono text-[10px] tabular-nums ${
                    item.active ? 'text-[#ff8a4c]' : 'text-[#6c7286]'
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Secondary Rally Links */}
      <div className="mt-4 space-y-1 border-t border-[#1a1d28] pt-4">
        {[
          {
            id: 'live',
            label: lang === 'sk' ? 'Živá réžia' : 'Live control',
            icon: Radio,
            onClick: () => {
              setMobileSidebarOpen(false);
              pushToast(
                lang === 'sk' ? 'Živá réžia je pripravená v režime Skupiny.' : 'Live control is available in Groups.',
                'orange'
              );
            },
          },
          {
            id: 'reports',
            label: lang === 'sk' ? 'Hlásenia' : 'Reports',
            icon: Flag,
            onClick: () => {
              setMobileSidebarOpen(false);
              pushToast(
                lang === 'sk' ? 'Žiadne otvorené hlásenia.' : 'No open reports.',
                'emerald'
              );
            },
          },
          {
            id: 'changelog',
            label: lang === 'sk' ? 'Záznam zmien' : 'Activity log',
            icon: History,
            onClick: () => {
              setMobileSidebarOpen(false);
              pushToast(
                lang === 'sk' ? 'Všetky zmeny sa automaticky ukladajú.' : 'All changes are saved automatically.',
                'emerald'
              );
            },
          },
          {
            id: 'export',
            label: lang === 'sk' ? 'Export' : 'Export',
            icon: Download,
            onClick: () => {
              setMobileSidebarOpen(false);
              handleExportJson();
            },
          },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] font-medium text-[#7c8194] transition-colors hover:bg-[#141720] hover:text-white"
            >
              <Icon className="h-4 w-4 shrink-0 text-[#6c7286]" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#08090d] text-[#f4f4f5]">
      {/* Slim Rally Top Header */}
      <header className="sticky top-0 z-30 flex h-[52px] items-center justify-between border-b border-[#1c1f2b] bg-[#0c0d12]/95 px-3 backdrop-blur-md sm:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={() => setMobileSidebarOpen((v) => !v)}
            aria-label={lang === 'sk' ? 'Menu' : 'Menu'}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#232634] bg-[#0f1117] text-[#8b90a3] transition-colors hover:text-white lg:hidden"
          >
            <Menu className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => navigateTo('categories')}
            className="flex shrink-0 items-center gap-2 whitespace-nowrap"
          >
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-[#ff6b1a] font-['Archivo'] text-[11px] font-black text-[#08090d]">
              R
            </span>
            <span className="font-['Archivo'] text-[15px] font-extrabold tracking-[-0.02em] text-white">
              Rally
            </span>
          </button>

          <span className="hidden items-center gap-2 pl-1 font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#7c8194] md:flex">
            <span className="h-1.5 w-1.5 rounded-full bg-[#ff6b1a]" />
            <span>{lang === 'sk' ? 'SPRÁVA TURNAJA' : 'TOURNAMENT ADMIN'}</span>
            <span className="text-[#353a4f]">/</span>
            <span className="text-[#a1a7b8]">{lang === 'sk' ? 'SPRÁVCA' : 'MANAGER'}</span>
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-3 sm:gap-4">
          {/* Compact SK / EN toggle */}
          <div className="inline-flex rounded-md border border-[#232634] bg-[#090a0f] p-0.5">
            {(['sk', 'en'] as Lang[]).map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => handleToggleLang(code)}
                className={`whitespace-nowrap rounded px-2 py-0.5 font-mono text-[10px] font-semibold uppercase transition-colors ${
                  lang === code
                    ? 'bg-[#232634] text-white'
                    : 'text-[#7c8194] hover:text-white'
                }`}
              >
                {code}
              </button>
            ))}
          </div>

          <span className="hidden text-xs font-medium text-[#8b90a3] sm:inline">
            Marek Culak
          </span>

          <button
            type="button"
            onClick={() => navigateTo('groups')}
            className="hidden items-center gap-1 whitespace-nowrap text-xs font-medium text-[#d4d7e3] transition-colors hover:text-[#ff8a4c] md:inline-flex"
          >
            <span>{lang === 'sk' ? 'Konzola rozhodcu' : 'Referee console'}</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() =>
              pushToast(
                lang === 'sk' ? 'Demo režim — prihlásený ako Marek Culak.' : 'Demo session active.',
                'orange'
              )
            }
            className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-[#232634] bg-[#0f1117] px-3 text-xs font-semibold text-white transition-colors hover:border-[#353a4f] hover:bg-[#141720]"
          >
            <LogOut className="hidden h-3 w-3 text-[#8b90a3] sm:inline" />
            <span>{lang === 'sk' ? 'Odhlásiť sa' : 'Sign out'}</span>
          </button>
        </div>
      </header>

      <div className="flex min-h-[calc(100vh-52px)]">
        {/* Desktop Persistent Sidebar */}
        <aside className="hidden w-[228px] shrink-0 border-r border-[#1c1f2b] bg-[#0c0d12] lg:block">
          <div className="sticky top-[52px] h-[calc(100vh-52px)] overflow-y-auto">
            {sidebarContent}
          </div>
        </aside>

        {/* Mobile Drawer Sidebar */}
        {mobileSidebarOpen && (
          <div className="fixed inset-0 z-40 flex lg:hidden">
            <div
              onClick={() => setMobileSidebarOpen(false)}
              className="fixed inset-0 bg-black/70 backdrop-blur-xs"
            />
            <aside className="relative z-10 h-full w-[248px] overflow-y-auto border-r border-[#1c1f2b] bg-[#0c0d12]">
              {sidebarContent}
            </aside>
          </div>
        )}

        <main className="min-w-0 flex-1 px-4 pb-20 pt-7 sm:px-8 lg:px-10">
          {activeView === 'settings' ? (
            <SettingsView
              meta={tournamentMeta}
              lang={lang}
              onSaveMeta={handleSaveMeta}
              onToggleTournamentStatus={handleToggleTournamentStatus}
              onRenameTable={handleRenameTable}
              onAddTable={handleAddTable}
              onDeleteTable={handleDeleteTable}
            />
          ) : activeView === 'bracket' ? (
            <BracketView
              categories={categories}
              groups={groups}
              lang={lang}
              onGeneratePlayoff={handleGeneratePlayoff}
              onOpenGroups={(catId) => {
                setSelectedGroupCategoryId(catId);
                setActiveView('groups');
              }}
            />
          ) : activeView === 'groups' ? (
            <GroupsView
              categories={categories}
              groups={groups}
              playersById={playersById}
              unassignedByCategory={unassignedByCategory}
              selectedCategoryId={selectedGroupCategoryId}
              lang={lang}
              stageLabels={t.stages}
              onSelectCategory={setSelectedGroupCategoryId}
              onRefresh={handleRefreshGroups}
              onAutoAssign={handleGenerateGroups}
              onOpenRules={(catId) => setRulesModalCategoryId(catId)}
              onToggleGroupPin={handleToggleGroupPin}
              onTogglePlayerPin={handleTogglePlayerPin}
              onMovePlayer={handleMovePlayer}
              onSwapPlayers={handleSwapPlayers}
              onRecordMatch={handleRecordMatch}
              onSimulateGroupMatches={handleSimulateGroupMatches}
              onGeneratePlayoff={handleGeneratePlayoff}
              onBackToCategories={() => setActiveView('categories')}
            />
          ) : (
            <div className="mx-auto max-w-[1180px]">
              {/* Rally Page Heading Band */}
              <section className="space-y-1 pb-5">
                <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#7c8194]">
                  {lang === 'sk' ? 'ŠTRUKTÚRA ŽREBU' : 'DRAW STRUCTURE'}
                </div>
                <div className="flex items-center gap-2.5">
                  <h1 className="font-['Archivo'] text-2xl font-extrabold tracking-[-0.02em] text-white sm:text-[30px]">
                    {t.appTitle}
                  </h1>
                  <button
                    type="button"
                    onClick={() =>
                      pushToast(
                        lang === 'sk'
                          ? 'Upravte vekové pásma na časovej osi alebo rovno na kartách.'
                          : 'Drag age bounds on the timeline or edit inline on category cards.',
                        'orange'
                      )
                    }
                    aria-label="Help"
                    className="text-[#7c8194] transition-colors hover:text-white"
                  >
                    <HelpCircle className="h-4 w-4" />
                  </button>
                </div>
                <p className="text-[13px] text-[#8b90a3]">
                  {lang === 'sk'
                    ? 'Vytváraj kategórie, vyvažuj skupiny a spravuj hráčov.'
                    : 'Create categories, balance groups, and manage players.'}
                </p>
              </section>

              {/* Always-Visible Inline Create Category Bar (Rally style) */}
              <form
                onSubmit={handleCreateCategory}
                className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-end"
              >
                <div className="min-w-0 flex-1">
                  <input
                    type="text"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder={
                      lang === 'sk'
                        ? 'Vytvoriť vekovú kategóriu...'
                        : 'Create an age category...'
                    }
                    className="h-[42px] w-full rounded-lg border border-[#232634] bg-[#0c0e14] px-3.5 text-sm text-white placeholder-[#6c7286] outline-none transition-colors focus:border-[#ff6b1a]"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5 sm:flex sm:items-end">
                  <div className="sm:w-[116px]">
                    <label className="mb-1 block text-[11px] font-medium text-[#8b90a3]">
                      {lang === 'sk' ? 'Najnižší vek' : 'Min age'}
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={maxTimelineAge}
                      value={newMin}
                      onChange={(e) =>
                        setNewMin(clamp(parseInt(e.target.value, 10) || 0, 0, maxTimelineAge))
                      }
                      className="h-[42px] w-full rounded-lg border border-[#232634] bg-[#0c0e14] px-3 font-mono text-sm tabular-nums text-white outline-none transition-colors focus:border-[#ff6b1a]"
                    />
                  </div>

                  <div className="sm:w-[116px]">
                    <label className="mb-1 block text-[11px] font-medium text-[#8b90a3]">
                      {lang === 'sk' ? 'Najvyšší vek' : 'Max age'}
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={maxTimelineAge}
                      value={newMax}
                      onChange={(e) =>
                        setNewMax(clamp(parseInt(e.target.value, 10) || 0, 0, maxTimelineAge))
                      }
                      className="h-[42px] w-full rounded-lg border border-[#232634] bg-[#0c0e14] px-3 font-mono text-sm tabular-nums text-white outline-none transition-colors focus:border-[#ff6b1a]"
                    />
                  </div>

                  <div className="col-span-2 sm:col-span-1 sm:w-[152px]">
                    <label className="mb-1 block text-[11px] font-medium text-[#8b90a3]">
                      {t.gender}
                    </label>
                    <select
                      value={newGender}
                      onChange={(e) => setNewGender(e.target.value as CategoryGender)}
                      className="h-[42px] w-full rounded-lg border border-[#232634] bg-[#0c0e14] px-3 text-sm text-white outline-none transition-colors focus:border-[#ff6b1a]"
                    >
                      <option value="all">{t.genders.all}</option>
                      <option value="M">{t.genders.M}</option>
                      <option value="F">{t.genders.F}</option>
                    </select>
                  </div>

                  <button
                    type="submit"
                    title={t.matchingNow(createPreviewCount)}
                    className="col-span-2 inline-flex h-[42px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-[#ff6b1a] px-4 text-sm font-bold text-[#08090d] transition-colors hover:bg-[#ff7f38] sm:col-span-1"
                  >
                    <Plus className="h-4 w-4 stroke-[2.5]" />
                    <span>
                      {lang === 'sk' ? 'Vytvoriť kategóriu' : 'Create category'}
                    </span>
                  </button>
                </div>
              </form>

              {/* Micro Summary & Utilities Row */}
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-[10.5px] font-semibold uppercase tracking-[0.1em] text-[#7c8194] tabular-nums">
                  <span className="text-[#a1a7b8]">
                    {lang === 'sk'
                      ? `${poolStats.total} HRÁČOV V ${categories.length} KATEGÓRIÁCH`
                      : `${poolStats.total} PLAYERS IN ${categories.length} CATEGORIES`}
                  </span>
                  {playerAssignments.unassignedCount > 0 && (
                    <span className="inline-flex items-center gap-1 text-amber-400">
                      <AlertTriangle className="h-3 w-3" />
                      {t.unassignedWarning(playerAssignments.unassignedCount)}
                    </span>
                  )}
                  {playerAssignments.overlapCount > 0 && (
                    <span className="inline-flex items-center gap-1 text-rose-400">
                      <AlertTriangle className="h-3 w-3" />
                      {t.overlapWarning(playerAssignments.overlapCount)}
                    </span>
                  )}
                  {playerAssignments.unassignedCount === 0 && playerAssignments.overlapCount === 0 && (
                    <span className="text-emerald-400/90">{t.allCovered}</span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {/* Compact accent color picker */}
                  <div
                    className="hidden items-center gap-1 rounded-md border border-[#232634] bg-[#0c0e14] px-2 py-1 sm:inline-flex"
                    title={t.colorLabel}
                  >
                    {COLOR_PALETTE.slice(0, 6).map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => setNewColor(hex)}
                        aria-label={hex}
                        className={`h-3 w-3 rounded-full transition-transform ${
                          newColor === hex ? 'scale-125 ring-1 ring-white' : 'opacity-65 hover:opacity-100'
                        }`}
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={handleShuffle}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#232634] bg-[#0f1117] px-2.5 py-1.5 text-[11px] font-medium text-[#d4d7e3] transition-colors hover:border-[#353a4f] hover:text-white"
                  >
                    <Shuffle className="h-3 w-3 text-[#ff6b1a]" />
                    <span>{t.shuffleAges}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleReset}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#232634] bg-[#0f1117] px-2.5 py-1.5 text-[11px] font-medium text-[#d4d7e3] transition-colors hover:border-[#353a4f] hover:text-white"
                  >
                    <RotateCcw className="h-3 w-3 text-[#7c8194]" />
                    <span>{lang === 'sk' ? 'Obnoviť' : 'Reset'}</span>
                  </button>
                </div>
              </div>

        {/* Interactive X-Axis Age Timeline Section */}
        <section
          id="timeline"
          className="scroll-mt-20 rounded-lg border border-[#232634] bg-[#0f1117] p-4 sm:p-6"
        >
          {/* Timeline Controls Bar */}
          <div className="mb-1 flex flex-wrap items-center justify-end gap-2.5">
            {/* Boundary Mode + Max Age + Fix Gaps */}
            <div className="flex flex-wrap items-center gap-2.5">
              {(coverageDiagnostics.gaps.length > 0 || coverageDiagnostics.overlaps.length > 0) && (
                <button
                  type="button"
                  onClick={handleFixGaps}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-300 transition-colors hover:bg-amber-500/20"
                >
                  <AlertTriangle className="h-3.5 w-3.5" />
                  <span>{t.fixGaps}</span>
                </button>
              )}

              <div className="inline-flex rounded-md border border-[#232634] bg-[#090a0f] p-0.5">
                <button
                  type="button"
                  onClick={() => setBoundaryMode('linked')}
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    boundaryMode === 'linked'
                      ? 'bg-[#232634] text-white'
                      : 'text-[#7c8194] hover:text-[#e4e4e7]'
                  }`}
                >
                  <Link2 className="h-3.5 w-3.5" />
                  <span>{t.linkedMode}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setBoundaryMode('free')}
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    boundaryMode === 'free'
                      ? 'bg-[#232634] text-white'
                      : 'text-[#7c8194] hover:text-[#e4e4e7]'
                  }`}
                >
                  <Unlink2 className="h-3.5 w-3.5" />
                  <span>{t.freeMode}</span>
                </button>
              </div>

              <label className="inline-flex items-center gap-2 rounded-md border border-[#232634] bg-[#090a0f] px-3 py-1.5 text-xs text-[#8b90a3]">
                <SlidersHorizontal className="h-3.5 w-3.5 text-[#7c8194]" />
                <span className="whitespace-nowrap">{t.maxAge}</span>
                <select
                  value={maxTimelineAge}
                  onChange={(e) => setMaxTimelineAge(Number(e.target.value))}
                  className="bg-transparent font-mono font-semibold text-white outline-none"
                >
                  {[60, 80, 90, 100, 120].map((val) => (
                    <option key={val} value={val} className="bg-[#141720] text-white">
                      {val}
                      {val === 100 ? '+' : ''}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          {/* Interactive Track Wrapper (includes pt-9 runway for drag readout above track) */}
          <div className="relative overflow-x-auto pb-1 pt-9">
            <div className="min-w-[720px]">
              <div className="flex items-stretch gap-2">
                {/* Dedicated Left Gender Gutter (zero overlap with blocks) */}
                {useDualLanes && (
                  <div className="flex w-11 shrink-0 select-none flex-col justify-between py-2.5 text-right font-mono text-[10px] font-semibold uppercase tracking-wider text-[#7c8194]">
                    <div className="flex h-[calc(50%-6px)] items-center justify-end pr-1">
                      {t.laneMen}
                    </div>
                    <div className="flex h-[calc(50%-6px)] items-center justify-end pr-1">
                      {t.laneWomen}
                    </div>
                  </div>
                )}

                {/* Track Area */}
                <div
                  ref={timelineTrackRef}
                  onPointerMove={handleTimelineHover}
                  onPointerLeave={() => setHoverInfo(null)}
                  onClick={handleEmptyTrackClick}
                  className="relative h-[268px] flex-1 cursor-pointer select-none overflow-visible rounded-md border border-[#232634] bg-[#090a0f] transition-colors hover:border-[#353a4f]"
                >
                  {/* Vertical Grid Hairlines */}
                  {ticks.map((tick) => {
                    if (tick === 0 || tick === maxTimelineAge) return null;
                    const leftPct = (tick / (maxTimelineAge + 1)) * 100;
                    return (
                      <div
                        key={`grid-${tick}`}
                        className="pointer-events-none absolute bottom-0 top-0 w-px bg-[#232634]/55"
                        style={{ left: `${leftPct}%` }}
                      />
                    );
                  })}

                  {/* Background Age-Density Histogram Bars */}
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 top-2 flex items-end">
                    {histogram.bins.map((bin) => {
                      const heightPct = bin.count > 0 ? Math.max(4, (bin.count / histogram.maxBin) * 86) : 0;
                      const isHovered = hoverInfo?.age === bin.age;
                      return (
                        <div
                          key={bin.age}
                          className="flex h-full flex-1 items-end px-[0.5px]"
                        >
                          <div
                            className="w-full rounded-t-[1px] transition-opacity duration-150"
                            style={{
                              height: `${heightPct}%`,
                              background: isHovered
                                ? 'rgba(249, 115, 22, 0.72)'
                                : 'linear-gradient(to top, rgba(249,115,22,0.22), rgba(255,255,255,0.14))',
                            }}
                          />
                        </div>
                      );
                    })}
                  </div>

                  {/* Smoothed Density Sparkline Overlay */}
                  <svg
                    viewBox="0 0 1000 100"
                    preserveAspectRatio="none"
                    className="pointer-events-none absolute inset-0 h-full w-full"
                  >
                    <defs>
                      <linearGradient id="sparkArea" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#f97316" stopOpacity="0.16" />
                        <stop offset="100%" stopColor="#f97316" stopOpacity="0" />
                      </linearGradient>
                    </defs>
                    {sparklineArea && <path d={sparklineArea} fill="url(#sparkArea)" />}
                    {sparklinePath && (
                      <path
                        d={sparklinePath}
                        fill="none"
                        stroke="#f97316"
                        strokeOpacity="0.45"
                        strokeWidth="1.5"
                      />
                    )}
                  </svg>

                  {/* Center Lane Hairline when Dual Gender Lanes are Active */}
                  {useDualLanes && (
                    <div className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-[#232634]/70" />
                  )}

                  {/* Clickable Gap Zones (Create New Division) */}
                  {coverageDiagnostics.gaps.map((g, i) => {
                    const leftPct = (g.start / (maxTimelineAge + 1)) * 100;
                    const widthPct = ((g.end - g.start + 1) / (maxTimelineAge + 1)) * 100;
                    const topClass =
                      g.lane === 'M'
                        ? 'top-2.5 bottom-[calc(50%+6px)]'
                        : g.lane === 'F'
                          ? 'top-[calc(50%+6px)] bottom-2.5'
                          : 'top-2.5 bottom-2.5';
                    const genderLabel =
                      g.lane === 'M'
                        ? t.filterMen
                        : g.lane === 'F'
                          ? t.filterWomen
                          : genderFilter === 'M'
                            ? t.filterMen
                            : genderFilter === 'F'
                              ? t.filterWomen
                              : t.genders.all;
                    return (
                      <button
                        type="button"
                        key={`gap-${g.lane}-${g.start}-${i}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleCreateDivisionInGap(g.start, g.end, g.lane);
                        }}
                        title={t.newDivisionTitle(g.start, g.end, genderLabel)}
                        aria-label={t.newDivisionTitle(g.start, g.end, genderLabel)}
                        className={`timeline-gap-pattern group/gap absolute z-[5] flex cursor-pointer flex-col items-center justify-center gap-1 overflow-hidden rounded border border-dashed border-amber-400/50 transition-colors duration-150 hover:border-[#ff6b1a] hover:bg-[#ff6b1a]/12 focus-visible:outline-2 focus-visible:outline-[#ff6b1a] ${topClass}`}
                        style={{ left: `calc(${leftPct}% + 1px)`, width: `calc(${widthPct}% - 2px)` }}
                      >
                        <span className="inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-semibold text-amber-200 transition-colors group-hover/gap:bg-[#090a0f]/85 group-hover/gap:text-[#fdba74]">
                          <Plus className="h-3 w-3 shrink-0" />
                          {widthPct >= 11 && <span>{t.newDivisionShort}</span>}
                        </span>
                        {widthPct >= 6 && (
                          <span className="truncate px-1 font-mono text-[10px] font-medium tabular-nums text-amber-300/85 group-hover/gap:text-white">
                            {g.start}–{g.end}
                          </span>
                        )}
                      </button>
                    );
                  })}

                  {/* Category Interactive Blocks */}
                  {visibleCategories.map((cat) => {
                    const clippedMin = clamp(cat.minAge, 0, maxTimelineAge);
                    const clippedMax = clamp(cat.maxAge, 0, maxTimelineAge);
                    if (cat.minAge > maxTimelineAge) return null;

                    const leftPct = (clippedMin / (maxTimelineAge + 1)) * 100;
                    const widthPct = ((clippedMax - clippedMin + 1) / (maxTimelineAge + 1)) * 100;
                    const stat = categoryStats.get(cat.id) ?? { count: 0, pct: 0 };

                    const isDraggingThis = dragState?.categoryId === cat.id;
                    const isHighlighted =
                      isDraggingThis ||
                      hoveredCategoryId === cat.id ||
                      focusedCategoryId === cat.id;

                    let verticalStyle: React.CSSProperties = { top: '10px', bottom: '10px' };
                    if (useDualLanes) {
                      if (cat.gender === 'M') {
                        verticalStyle = { top: '10px', bottom: 'calc(50% + 6px)' };
                      } else if (cat.gender === 'F') {
                        verticalStyle = { top: 'calc(50% + 6px)', bottom: '10px' };
                      }
                    }

                    const isCompact = widthPct < 10;
                    const isTiny = widthPct < 5.2;
                    const hasRightNeighbor = !dragState && !!findRightAgeNeighbor(cat);
                    const hasMergePartner =
                      cat.gender !== 'all' &&
                      useDualLanes &&
                      widthPct >= 8 &&
                      !dragState &&
                      !!findMergeGenderPartner(cat);

                    return (
                      <div
                        key={cat.id}
                        onPointerEnter={() => !dragState && setHoveredCategoryId(cat.id)}
                        onPointerLeave={() => !dragState && setHoveredCategoryId(null)}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!dragState) scrollToCategoryCard(cat.id);
                        }}
                        className={`group absolute z-10 flex flex-col justify-between overflow-visible rounded-md border transition-colors duration-100 hover:z-40 ${
                          isHighlighted ? 'z-20' : ''
                        }`}
                        style={{
                          left: `calc(${leftPct}% + 1px)`,
                          width: `calc(${widthPct}% - 2px)`,
                          ...verticalStyle,
                          backgroundColor: hexToRgba(cat.color, isHighlighted ? 0.24 : 0.14),
                          borderColor: hexToRgba(cat.color, isHighlighted ? 0.92 : 0.48),
                        }}
                      >
                        {/* Block Content (dedicated header top + progress bottom) */}
                        <div className="flex h-full flex-col justify-between overflow-hidden px-3 py-2">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              {!isTiny && (
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className="truncate font-['Archivo'] text-xs font-bold leading-tight text-white sm:text-[13px]"
                                    title={cat.name}
                                  >
                                    {cat.name}
                                  </span>
                                  {!isCompact && (
                                    <span
                                      className="shrink-0 font-mono text-[10px] font-semibold opacity-85"
                                      style={{ color: cat.color }}
                                    >
                                      {t.gendersShort[cat.gender]}
                                    </span>
                                  )}
                                </div>
                              )}
                              {!isCompact && (
                                <div className="mt-0.5 truncate font-mono text-[11px] tabular-nums text-[#d4d4d8]/85">
                                  {cat.minAge}–{cat.maxAge}
                                  {cat.maxAge >= maxTimelineAge && maxTimelineAge === 100 ? '+' : ''}
                                </div>
                              )}
                            </div>

                            {!isTiny && (
                              <div className="shrink-0 text-right tabular-nums leading-tight">
                                <div className="font-['Archivo'] text-sm font-bold text-white sm:text-base">
                                  {stat.count}
                                </div>
                                {!isCompact && (
                                  <div className="font-mono text-[10px] text-[#8b90a3]">
                                    {stat.pct}%
                                  </div>
                                )}
                              </div>
                            )}
                          </div>

                          {/* Bottom Action Row + Share Bar (strictly below header text) */}
                          {!isTiny && (
                            <div className="space-y-1.5">
                              {widthPct >= 8 && !dragState && (
                                <div className="flex items-center justify-center gap-1.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                                  {cat.gender === 'all' && (
                                    <button
                                      type="button"
                                      title={t.splitGenderTitle}
                                      onPointerEnter={() => setHoverInfo(null)}
                                      onPointerMove={(e) => e.stopPropagation()}
                                      onPointerDown={(e) => e.stopPropagation()}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleSplitGender(cat);
                                      }}
                                      className="inline-flex h-6 items-center gap-1 whitespace-nowrap rounded border border-[#353a4f] bg-[#090a0f]/95 px-2 text-[10px] font-semibold text-white shadow-sm transition-colors hover:border-[#ff6b1a] hover:text-[#fdba74]"
                                    >
                                      <Rows2 className="h-3 w-3 shrink-0 text-[#ff6b1a]" />
                                      {widthPct >= 22 && <span>{t.splitGender}</span>}
                                    </button>
                                  )}
                                  {cat.minAge < cat.maxAge && (
                                    <button
                                      type="button"
                                      title={t.splitAgeTitle}
                                      onPointerEnter={() => setHoverInfo(null)}
                                      onPointerMove={(e) => e.stopPropagation()}
                                      onPointerDown={(e) => e.stopPropagation()}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleSplitCategory(cat);
                                      }}
                                      className="inline-flex h-6 items-center gap-1 whitespace-nowrap rounded border border-[#353a4f] bg-[#090a0f]/95 px-2 text-[10px] font-semibold text-white shadow-sm transition-colors hover:border-[#ff6b1a] hover:text-[#fdba74]"
                                    >
                                      <Columns2 className="h-3 w-3 shrink-0 text-[#ff6b1a]" />
                                      {(cat.gender === 'all' ? widthPct >= 22 : widthPct >= 14) && (
                                        <span>{t.splitAgeShort}</span>
                                      )}
                                    </button>
                                  )}
                                </div>
                              )}
                              <div className="h-[3px] w-full overflow-hidden rounded-full bg-black/35">
                                <div
                                  className="h-full rounded-full transition-all duration-150"
                                  style={{
                                    width: `${Math.min(100, stat.pct * 2.2)}%`,
                                    backgroundColor: cat.color,
                                  }}
                                />
                              </div>
                            </div>
                          )}
                        </div>

                        {/* Horizontal Seam Merge Button (centered inside the 12px dual-lane gap) */}
                        {hasMergePartner && (
                          <button
                            type="button"
                            title={t.mergeGenderTitle}
                            onPointerEnter={() => setHoverInfo(null)}
                            onPointerMove={(e) => e.stopPropagation()}
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleMergeGender(cat);
                            }}
                            className={`absolute left-1/2 z-40 inline-flex h-5 -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded border border-[#ff6b1a]/80 bg-[#090a0f] px-2 text-[10px] font-semibold text-[#fdba74] opacity-0 shadow-md transition-opacity duration-150 hover:bg-[#ff6b1a] hover:text-[#090a0f] group-hover:opacity-100 ${
                              cat.gender === 'M' ? '-bottom-[16px]' : '-top-[16px]'
                            }`}
                          >
                            <Combine className="h-3 w-3 shrink-0" />
                            {widthPct >= 14 && <span>{t.mergeGender}</span>}
                          </button>
                        )}

                        {/* Vertical Seam Merge Button (adjacent same-gender age neighbor on the right) */}
                        {hasRightNeighbor && (() => {
                          const rightNeighbor = findRightAgeNeighbor(cat)!;
                          return (
                            <button
                              type="button"
                              title={`${t.mergeAgeTitle}: ${cat.name} + ${rightNeighbor.name}`}
                              aria-label={`${t.mergeAgeTitle}: ${cat.name} + ${rightNeighbor.name}`}
                              onPointerEnter={() => setHoverInfo(null)}
                              onPointerMove={(e) => e.stopPropagation()}
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleMergePair(cat, rightNeighbor);
                              }}
                              className="absolute -right-[13px] top-1/2 z-50 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full border border-[#ff6b1a]/90 bg-[#090a0f] text-[#fdba74] opacity-0 shadow-md transition-all duration-150 hover:scale-110 hover:bg-[#ff6b1a] hover:text-[#090a0f] group-hover:opacity-100"
                            >
                              <GitMerge className="h-3 w-3" />
                            </button>
                          );
                        })()}

                        {/* Left Drag Handle */}
                        <div
                          role="slider"
                          aria-label={`${cat.name} ${t.minAge}`}
                          aria-valuemin={0}
                          aria-valuemax={cat.maxAge}
                          aria-valuenow={cat.minAge}
                          tabIndex={0}
                          onPointerDown={(e) => startDrag(e, cat, 'left')}
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => {
                            if (e.key === 'ArrowLeft') {
                              e.preventDefault();
                              handleBoundaryInputChange(cat.id, 'left', String(cat.minAge - 1));
                            } else if (e.key === 'ArrowRight') {
                              e.preventDefault();
                              handleBoundaryInputChange(cat.id, 'left', String(cat.minAge + 1));
                            }
                          }}
                          className="absolute -left-[6px] bottom-0 top-0 z-30 flex w-[13px] cursor-ew-resize touch-none items-center justify-center focus-visible:outline-2 focus-visible:outline-[#ff6b1a]"
                        >
                          <div
                            className={`h-full w-[2px] transition-opacity duration-100 ${
                              isDraggingThis && dragState?.side === 'left'
                                ? 'bg-[#ff6b1a] opacity-100'
                                : 'bg-white/60 opacity-0 group-hover:opacity-100'
                            }`}
                          />
                        </div>

                        {/* Right Drag Handle */}
                        <div
                          role="slider"
                          aria-label={`${cat.name} ${t.maxAgeInput}`}
                          aria-valuemin={cat.minAge}
                          aria-valuemax={maxTimelineAge}
                          aria-valuenow={cat.maxAge}
                          tabIndex={0}
                          onPointerDown={(e) => startDrag(e, cat, 'right')}
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => {
                            if (e.key === 'ArrowLeft') {
                              e.preventDefault();
                              handleBoundaryInputChange(cat.id, 'right', String(cat.maxAge - 1));
                            } else if (e.key === 'ArrowRight') {
                              e.preventDefault();
                              handleBoundaryInputChange(cat.id, 'right', String(cat.maxAge + 1));
                            }
                          }}
                          className="absolute -right-[6px] bottom-0 top-0 z-30 flex w-[13px] cursor-ew-resize touch-none items-center justify-center focus-visible:outline-2 focus-visible:outline-[#ff6b1a]"
                        >
                          <div
                            className={`h-full w-[2px] transition-opacity duration-100 ${
                              isDraggingThis && dragState?.side === 'right'
                                ? 'bg-[#ff6b1a] opacity-100'
                                : hasRightNeighbor
                                  ? 'bg-[#ff6b1a]/60 opacity-0 group-hover:opacity-100'
                                  : 'bg-white/60 opacity-0 group-hover:opacity-100'
                            }`}
                          />
                        </div>
                      </div>
                    );
                  })}

                  {/* Overlap Hatched Overlay (Free Range Warning) */}
                  {coverageDiagnostics.overlaps.map((o, i) => {
                    const leftPct = (o.start / (maxTimelineAge + 1)) * 100;
                    const widthPct = ((o.end - o.start + 1) / (maxTimelineAge + 1)) * 100;
                    const topClass =
                      o.lane === 'M'
                        ? 'top-2.5 bottom-[calc(50%+6px)]'
                        : o.lane === 'F'
                          ? 'top-[calc(50%+6px)] bottom-2.5'
                          : 'top-2.5 bottom-2.5';
                    return (
                      <div
                        key={`ov-${o.lane}-${o.start}-${i}`}
                        className={`timeline-overlap-pattern pointer-events-none absolute z-20 rounded border border-rose-500/70 ${topClass}`}
                        style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                      >
                        {widthPct >= 6 && (
                          <span className="absolute left-1/2 top-1 -translate-x-1/2 whitespace-nowrap rounded bg-rose-950/95 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-rose-300">
                            {t.overlapLabel}
                          </span>
                        )}
                      </div>
                    );
                  })}

                  {/* Active Drag Vertical Snap Line & Live Readout */}
                  {dragState && (
                    <div
                      className="pointer-events-none absolute bottom-0 top-0 z-40 w-[2px] bg-[#ff6b1a]"
                      style={{
                        left: `${
                          ((dragState.side === 'left'
                            ? dragState.currentAge
                            : dragState.currentAge + 1) /
                            (maxTimelineAge + 1)) *
                          100
                        }%`,
                      }}
                    >
                      <div
                        className={`absolute -top-[30px] whitespace-nowrap rounded border border-[#ff6b1a]/80 bg-[#141720]/95 px-2.5 py-0.5 font-mono text-xs font-bold tabular-nums text-white shadow-lg ${
                          dragState.currentAge < 8
                            ? 'left-0'
                            : dragState.currentAge > maxTimelineAge - 8
                              ? 'right-0'
                              : 'left-1/2 -translate-x-1/2'
                        }`}
                      >
                        {t.ageLabel}: {dragState.currentAge}
                      </div>
                    </div>
                  )}

                  {/* Hover Crosshair & Floating Tooltip (offset clear of buttons & seam merge icon) */}
                  {hoverInfo && hoveredBin && !dragState && (
                    <>
                      <div
                        className="pointer-events-none absolute bottom-0 top-0 z-30 w-px bg-white/35"
                        style={{ left: `${hoverInfo.xPercent}%` }}
                      />
                      <div
                        className="pointer-events-none absolute bottom-2.5 z-30 w-56 rounded-md border border-[#353a4f] bg-[#141720]/95 px-3 py-2.5 shadow-xl backdrop-blur-md"
                        style={{
                          left:
                            hoverInfo.xPercent > 64
                              ? `calc(${hoverInfo.xPercent}% - 264px)`
                              : `calc(${hoverInfo.xPercent}% + 40px)`,
                        }}
                      >
                        <div className="flex items-baseline justify-between gap-2 border-b border-[#232634] pb-1.5">
                          <span className="font-['Archivo'] text-sm font-bold tabular-nums text-white">
                            {t.ageLabel} {hoverInfo.age}
                            {hoverInfo.age === maxTimelineAge && maxTimelineAge === 100 ? '+' : ''}
                          </span>
                          <span className="font-mono text-xs font-semibold tabular-nums text-[#ff6b1a]">
                            {hoveredBin.count} {formatPlayersCount(hoveredBin.count, lang)}
                          </span>
                        </div>
                        <div className="mt-1.5 space-y-1 text-[11px] tabular-nums text-[#8b90a3]">
                          <div className="flex justify-between">
                            <span>{t.filterMen} / {t.filterWomen}</span>
                            <span className="font-mono text-[#e4e4e7]">
                              {hoveredBin.countM} M · {hoveredBin.countF} {t.gendersShort.F}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span>{t.cumulative}</span>
                            <span className="font-mono text-[#e4e4e7]">
                              {hoveredBin.cumulative} / {histogram.scopedTotal} (
                              {histogram.scopedTotal > 0
                                ? Math.round((hoveredBin.cumulative / histogram.scopedTotal) * 100)
                                : 0}
                              %)
                            </span>
                          </div>
                          <div className="pt-1 text-[11px]">
                            {hoveredCats.length === 0 ? (
                              <span className="font-medium text-amber-400">{t.gapLabel}</span>
                            ) : (
                              <div className="flex flex-wrap gap-1.5">
                                {hoveredCats.map((c) => (
                                  <span
                                    key={c.id}
                                    className="inline-flex items-center gap-1 font-medium text-[#e4e4e7]"
                                  >
                                    <span
                                      className="inline-block h-1.5 w-1.5 rounded-full"
                                      style={{ backgroundColor: c.color }}
                                    />
                                    {c.name}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </div>

              {/* X-Axis Numeric Tick Marks (aligned pixel-for-pixel with track) */}
              <div className={`relative mt-2 h-5 select-none font-mono text-[11px] tabular-nums text-[#7c8194] ${useDualLanes ? 'ml-[52px]' : ''}`}>
                {ticks.map((tick) => {
                  const pct = (tick / (maxTimelineAge + 1)) * 100;
                  const alignClass =
                    tick === 0
                      ? 'translate-x-0'
                      : tick === maxTimelineAge
                        ? '-translate-x-full'
                        : '-translate-x-1/2';
                  return (
                    <span
                      key={`tick-${tick}`}
                      className={`absolute top-0 ${alignClass}`}
                      style={{ left: `${tick === maxTimelineAge ? 100 : pct}%` }}
                    >
                      {tick}
                      {tick === maxTimelineAge && maxTimelineAge === 100 ? '+' : ''}
                    </span>
                  );
                })}
              </div>
            </div>
          </div>

          <p className="mt-2 text-xs text-[#7c8194]">{t.timelineHint}</p>
        </section>

        {/* Category Cards Grid */}
        <section id="categories" className="mt-6 scroll-mt-20">
          {visibleCategories.length === 0 ? (
            <div className="rounded-xl border border-[#232634] bg-[#0f1117] px-6 py-12 text-center">
              <p className="text-sm text-[#8b90a3]">{t.noCategoriesMatch}</p>
              <button
                type="button"
                onClick={() => setGenderFilter('all')}
                className="mt-4 rounded-lg bg-[#ff6b1a] px-4 py-2 text-sm font-bold text-[#08090d] transition-colors hover:bg-[#ff7f38]"
              >
                {t.showAllCategories}
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              {visibleCategories.map((cat) => {
                const stat = categoryStats.get(cat.id) ?? { count: 0, pct: 0, players: [] };
                const catGroups = groups.filter((g) => g.categoryId === cat.id);
                const isFocused = focusedCategoryId === cat.id || hoveredCategoryId === cat.id;
                const isEditingName = editingNameId === cat.id;
                const isConfirmingDelete = confirmDeleteId === cat.id;
                const isLocked = cat.registrationLocked;

                return (
                  <article
                    key={cat.id}
                    id={`card-${cat.id}`}
                    onPointerEnter={() => setHoveredCategoryId(cat.id)}
                    onPointerLeave={() => setHoveredCategoryId(null)}
                    className={`flex flex-col justify-between rounded-xl border bg-[#0f1117] p-5 transition-colors duration-150 ${
                      isFocused ? 'border-[#ff6b1a]/65' : 'border-[#232634] hover:border-[#353a4f]'
                    }`}
                  >
                    <div>
                      {/* Format Kicker + Lock Indicator */}
                      <div className="mb-3 flex items-center justify-between gap-2 font-mono text-[10px] font-semibold tracking-[0.12em] text-[#7c8194]">
                        <span className="truncate uppercase">
                          {formatFormatLine(cat.rules, lang)}
                        </span>
                        {isLocked && (
                          <span className="inline-flex shrink-0 items-center gap-1 tracking-normal text-amber-400">
                            <Lock className="h-3 w-3" />
                            <span>{lang === 'sk' ? 'Zamknutá' : 'Locked'}</span>
                          </span>
                        )}
                      </div>

                      {/* Main Card Header: Badge tile + Title + Large Player Count */}
                      <div className="flex items-start justify-between gap-4">
                        <div className="flex min-w-0 items-center gap-3.5">
                          <div
                            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border font-['Archivo'] text-sm font-bold"
                            style={{
                              backgroundColor: hexToRgba(cat.color, 0.14),
                              borderColor: hexToRgba(cat.color, 0.35),
                              color: cat.color,
                            }}
                          >
                            {getCategoryMonogram(cat.name)}
                          </div>

                          <div className="min-w-0">
                            {isEditingName ? (
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  handleCommitRename(cat.id);
                                }}
                                className="flex items-center gap-1.5"
                              >
                                <input
                                  type="text"
                                  autoFocus
                                  value={editingNameValue}
                                  onChange={(e) => setEditingNameValue(e.target.value)}
                                  onBlur={() => handleCommitRename(cat.id)}
                                  className="w-full min-w-[120px] rounded border border-[#ff6b1a] bg-[#090a0f] px-2 py-1 text-sm font-semibold text-white outline-none"
                                />
                                <button
                                  type="submit"
                                  aria-label="Save"
                                  className="rounded bg-[#ff6b1a] p-1 text-[#08090d]"
                                >
                                  <Check className="h-3.5 w-3.5" />
                                </button>
                              </form>
                            ) : (
                              <h3
                                onDoubleClick={() => {
                                  if (isLocked) return;
                                  setEditingNameId(cat.id);
                                  setEditingNameValue(cat.name);
                                }}
                                className="truncate font-['Archivo'] text-[17px] font-bold leading-snug text-white"
                                title={cat.name}
                              >
                                {cat.name}
                              </h3>
                            )}

                            <p className="mt-0.5 truncate text-xs tabular-nums text-[#8b90a3]">
                              {lang === 'sk' ? `Vek ${cat.minAge}–${cat.maxAge}` : `Age ${cat.minAge}–${cat.maxAge}`} ·{' '}
                              {t.genders[cat.gender]} · {stat.pct} %
                            </p>
                          </div>
                        </div>

                        <div className="shrink-0 text-right tabular-nums">
                          <div className="font-['Archivo'] text-[26px] font-extrabold leading-none text-white">
                            {stat.count}
                          </div>
                          <div className="mt-1 font-mono text-[9.5px] font-semibold uppercase tracking-[0.12em] text-[#7c8194]">
                            {formatPlayersCount(stat.count, lang)}
                          </div>
                        </div>
                      </div>

                      {isLocked ? (
                        <div className="mt-4 border-t border-[#1e2230] pt-3.5">
                          <p className="text-[12.5px] leading-relaxed text-[#8b90a3]">
                            {lang === 'sk'
                              ? 'Skupiny sú zamknuté. Kategóriu už nie je možné premenovať, rozdeliť, zlúčiť ani upraviť pravidlá.'
                              : 'Groups are locked. This category can no longer be renamed, split, merged, or have its rules edited.'}
                          </p>
                        </div>
                      ) : (
                        <>
                          {/* Compact Rules Summary */}
                          <p className="mt-2.5 truncate text-[11px] text-[#7c8194]">
                            {formatRulesSummary(cat.rules, lang)}
                            {catGroups.length > 0 && (
                              <span className="ml-1.5 font-mono text-[#8b90a3]">
                                · {catGroups.length} {lang === 'sk' ? 'sk.' : 'gr.'}
                              </span>
                            )}
                          </p>

                          {/* Crisp 4-button Equal-Width Action Row (Rally style) */}
                          <div className="mt-3.5 grid grid-cols-2 gap-2 border-t border-[#1e2230] pt-3.5 sm:grid-cols-4">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingNameId(cat.id);
                                setEditingNameValue(cat.name);
                              }}
                              title={t.rename}
                              className="inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-[#232634] bg-[#0b0d13] px-2 text-xs font-medium text-[#e4e7f0] transition-colors hover:border-[#353a4f] hover:bg-[#141720]"
                            >
                              <Pencil className="h-3.5 w-3.5 shrink-0 text-[#8b90a3]" />
                              <span>{t.rename}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setRulesModalCategoryId(cat.id)}
                              title={lang === 'sk' ? 'Upraviť pravidlá' : 'Edit rules'}
                              className="inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-[#232634] bg-[#0b0d13] px-2 text-xs font-medium text-[#e4e7f0] transition-colors hover:border-[#ff6b1a]/55 hover:bg-[#141720]"
                            >
                              <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-[#ff6b1a]" />
                              <span>{lang === 'sk' ? 'Upraviť pravidlá' : 'Rules'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSplitCategory(cat)}
                              title={t.splitAgeTitle}
                              className="inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-[#232634] bg-[#0b0d13] px-2 text-xs font-medium text-[#e4e7f0] transition-colors hover:border-[#353a4f] hover:bg-[#141720]"
                            >
                              <Columns2 className="h-3.5 w-3.5 shrink-0 text-[#8b90a3]" />
                              <span>{t.split}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleMergeCategory(cat)}
                              title={t.mergeAgeTitle}
                              className="inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-[#232634] bg-[#0b0d13] px-2 text-xs font-medium text-[#e4e7f0] transition-colors hover:border-[#353a4f] hover:bg-[#141720]"
                            >
                              <GitMerge className="h-3.5 w-3.5 shrink-0 text-[#8b90a3]" />
                              <span>{t.merge}</span>
                            </button>
                          </div>
                        </>
                      )}

                      {/* Single Tight Row of 5 Status Pills */}
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {STAGES.map((stageKey) => (
                          <button
                            key={stageKey}
                            type="button"
                            onClick={() => {
                              if (stageKey === 'registration' && (isLocked || cat.stage !== 'registration')) {
                                handleRequestReopen(cat.id);
                                return;
                              }
                              setCategories((prev) =>
                                prev.map((c) =>
                                  c.id === cat.id ? { ...c, stage: stageKey } : c
                                )
                              );
                            }}
                            className={`whitespace-nowrap rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${getStageColorClasses(
                              stageKey,
                              cat.stage === stageKey
                            )}`}
                          >
                            {t.stages[stageKey]}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Footer: Launch / Locked Actions + Secondary Inline Controls */}
                    <div className="mt-3.5 space-y-3">
                      {isLocked ? (
                        <div className="space-y-2">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedGroupCategoryId(cat.id);
                                setActiveView('groups');
                              }}
                              className="flex h-10 flex-1 items-center justify-center gap-2 rounded-lg border border-[#232634] bg-[#0b0d13] px-4 text-xs font-semibold text-white transition-colors hover:border-[#ff6b1a]/55 hover:bg-[#141720]"
                            >
                              <LayoutGrid className="h-3.5 w-3.5 text-[#ff6b1a]" />
                              <span>
                                {lang === 'sk' ? 'Otvoriť skupiny' : 'Open groups'}
                                {catGroups.length > 0 ? ` (${catGroups.length})` : ''}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRequestReopen(cat.id)}
                              title={lang === 'sk' ? 'Odomknúť registráciu' : 'Unlock registration'}
                              className="inline-flex h-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-[#232634] bg-[#0b0d13] px-3 text-xs font-semibold text-[#8b90a3] transition-colors hover:border-amber-500/50 hover:text-amber-200"
                            >
                              <Unlock className="h-3.5 w-3.5" />
                              <span>{lang === 'sk' ? 'Odomknúť' : 'Unlock'}</span>
                            </button>
                          </div>
                          {cat.rules.playoffEnabled && !cat.playoffGenerated && (
                            <p className="text-[11px] text-[#7c8194]">
                              {lang === 'sk'
                                ? 'Ďalší krok: play-off (dostupné po dokončení skupín v sekcii Pavúk).'
                                : 'Next step: play-off (available in Bracket once groups finish).'}
                            </p>
                          )}
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setLaunchPreviewId(cat.id)}
                          className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#ff6b1a] text-[13.5px] font-bold text-[#08090d] transition-colors hover:bg-[#ff7f38] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff6b1a]"
                        >
                          <Play className="h-3.5 w-3.5 fill-current" />
                          <span>{t.launchCategory}</span>
                        </button>
                      )}

                      {/* Compact Secondary Row: Age Inputs, Gender Split/Merge & Delete */}
                      {!isLocked && (
                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1e2230] pt-3">
                          <div className="flex items-center gap-1.5">
                            <label className="flex items-center gap-1 rounded-md border border-[#232634] bg-[#090a0f] px-2 py-1 text-[11px]">
                              <span className="text-[#7c8194]">{t.minAge}</span>
                              <input
                                type="number"
                                min={0}
                                max={maxTimelineAge}
                                value={cat.minAge}
                                onChange={(e) =>
                                  handleBoundaryInputChange(cat.id, 'left', e.target.value)
                                }
                                className="w-10 bg-transparent text-right font-mono text-xs font-semibold tabular-nums text-white outline-none"
                              />
                            </label>
                            <label className="flex items-center gap-1 rounded-md border border-[#232634] bg-[#090a0f] px-2 py-1 text-[11px]">
                              <span className="text-[#7c8194]">{t.maxAgeInput}</span>
                              <input
                                type="number"
                                min={0}
                                max={maxTimelineAge}
                                value={cat.maxAge}
                                onChange={(e) =>
                                  handleBoundaryInputChange(cat.id, 'right', e.target.value)
                                }
                                className="w-10 bg-transparent text-right font-mono text-xs font-semibold tabular-nums text-white outline-none"
                              />
                            </label>
                          </div>

                          <div className="flex items-center gap-1">
                            {cat.gender === 'all' ? (
                              <button
                                type="button"
                                onClick={() => handleSplitGender(cat)}
                                title={t.splitGenderTitle}
                                className="inline-flex items-center gap-1 rounded-md border border-[#232634] bg-[#0b0d13] px-2 py-1 text-[11px] font-medium text-[#d4d7e3] transition-colors hover:border-[#ff6b1a]/55 hover:text-white"
                              >
                                <Rows2 className="h-3 w-3 text-[#ff6b1a]" />
                                <span>{t.splitGender}</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={!findMergeGenderPartner(cat)}
                                onClick={() => handleMergeGender(cat)}
                                title={
                                  findMergeGenderPartner(cat)
                                    ? t.mergeGenderTitle
                                    : t.toastNoGenderPartner
                                }
                                className="inline-flex items-center gap-1 rounded-md border border-[#232634] bg-[#0b0d13] px-2 py-1 text-[11px] font-medium text-[#d4d7e3] transition-colors hover:border-[#ff6b1a]/55 hover:text-white disabled:opacity-40"
                              >
                                <Combine className="h-3 w-3 text-[#ff6b1a]" />
                                <span>{t.mergeGender}</span>
                              </button>
                            )}

                            {isConfirmingDelete ? (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleDeleteCategory(cat)}
                                  className="rounded bg-rose-600 px-2 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-rose-500"
                                >
                                  {t.confirmDelete}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="rounded px-1.5 py-1 text-[11px] text-[#8b90a3] hover:text-white"
                                >
                                  {t.cancel}
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(cat.id)}
                                aria-label={t.delete}
                                title={t.delete}
                                className="rounded p-1.5 text-[#7c8194] transition-colors hover:bg-rose-500/15 hover:text-rose-400"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
            </div>
          )}
        </main>
      </div>

      {/* Player Pool Inspector Drawer */}
      {showInspector && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            onClick={() => setShowInspector(false)}
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
          />
          <aside className="relative z-10 flex h-full w-full max-w-2xl flex-col border-l border-[#232634] bg-[#090a0f]">
            {/* Drawer Header */}
            <div className="flex items-start justify-between gap-4 border-b border-[#232634] px-5 py-4">
              <div>
                <h2 className="font-['Archivo'] text-lg font-bold text-white">
                  {t.inspectorTitle}
                </h2>
                <p className="mt-0.5 text-xs text-[#8b90a3]">
                  {t.inspectorSub(poolStats.total)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowInspector(false)}
                aria-label={t.close}
                className="rounded-md p-1.5 text-[#8b90a3] transition-colors hover:bg-[#232634] hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Summary Strip */}
            <div className="grid grid-cols-3 divide-x divide-[#232634] border-b border-[#232634] bg-[#0f1117] text-center">
              <div className="px-3 py-2.5">
                <div className="font-['Archivo'] text-lg font-bold tabular-nums text-white">
                  {playerAssignments.assignedCount}
                </div>
                <div className="text-[11px] text-[#7c8194]">{t.assignAssigned}</div>
              </div>
              <div className="px-3 py-2.5">
                <div
                  className={`font-['Archivo'] text-lg font-bold tabular-nums ${
                    playerAssignments.unassignedCount > 0 ? 'text-amber-400' : 'text-[#52525b]'
                  }`}
                >
                  {playerAssignments.unassignedCount}
                </div>
                <div className="text-[11px] text-[#7c8194]">{t.assignUnassigned}</div>
              </div>
              <div className="px-3 py-2.5">
                <div
                  className={`font-['Archivo'] text-lg font-bold tabular-nums ${
                    playerAssignments.overlapCount > 0 ? 'text-rose-400' : 'text-[#52525b]'
                  }`}
                >
                  {playerAssignments.overlapCount}
                </div>
                <div className="text-[11px] text-[#7c8194]">{t.assignOverlap}</div>
              </div>
            </div>

            {/* Search & Filters */}
            <div className="flex flex-wrap items-center gap-2 border-b border-[#232634] bg-[#0f1117] px-5 py-3">
              <div className="relative min-w-[180px] flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#7c8194]" />
                <input
                  type="text"
                  value={inspectorSearch}
                  onChange={(e) => setInspectorSearch(e.target.value)}
                  placeholder={t.searchPlayers}
                  className="h-9 w-full rounded-md border border-[#232634] bg-[#090a0f] pl-8 pr-3 text-xs text-white placeholder-[#52525b] outline-none focus:border-[#ff6b1a]"
                />
              </div>

              <select
                value={inspectorGender}
                onChange={(e) => setInspectorGender(e.target.value as 'all' | 'M' | 'F')}
                className="h-9 rounded-md border border-[#232634] bg-[#090a0f] px-2.5 text-xs text-white outline-none focus:border-[#ff6b1a]"
              >
                <option value="all">{t.filterAll}</option>
                <option value="M">{t.filterMen}</option>
                <option value="F">{t.filterWomen}</option>
              </select>

              <select
                value={inspectorStatus}
                onChange={(e) =>
                  setInspectorStatus(
                    e.target.value as 'all' | 'assigned' | 'unassigned' | 'overlap'
                  )
                }
                className="h-9 rounded-md border border-[#232634] bg-[#090a0f] px-2.5 text-xs text-white outline-none focus:border-[#ff6b1a]"
              >
                <option value="all">{t.assignAll}</option>
                <option value="assigned">{t.assignAssigned}</option>
                <option value="unassigned">{t.assignUnassigned}</option>
                <option value="overlap">{t.assignOverlap}</option>
              </select>

              <button
                type="button"
                onClick={() =>
                  setInspectorSort((curr) =>
                    curr === 'ageAsc' ? 'ageDesc' : curr === 'ageDesc' ? 'name' : 'ageAsc'
                  )
                }
                className="inline-flex h-9 items-center gap-1 whitespace-nowrap rounded-md border border-[#232634] bg-[#090a0f] px-2.5 text-xs font-medium text-[#d4d4d8] hover:border-[#353a4f]"
              >
                <ArrowUpDown className="h-3.5 w-3.5 text-[#7c8194]" />
                <span>
                  {inspectorSort === 'ageAsc'
                    ? t.sortAgeAsc
                    : inspectorSort === 'ageDesc'
                      ? t.sortAgeDesc
                      : t.sortName}
                </span>
              </button>
            </div>

            {/* Table Rows */}
            <div className="flex-1 overflow-y-auto">
              {inspectorPlayers.length === 0 ? (
                <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
                  <p className="text-sm text-[#8b90a3]">{t.emptyPlayers}</p>
                  <button
                    type="button"
                    onClick={() => {
                      setInspectorSearch('');
                      setInspectorGender('all');
                      setInspectorStatus('all');
                    }}
                    className="mt-3 rounded-md border border-[#232634] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#141720]"
                  >
                    {t.clearFilters}
                  </button>
                </div>
              ) : (
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="sticky top-0 z-10 border-b border-[#232634] bg-[#141720] text-[11px] font-medium text-[#7c8194]">
                    <tr>
                      <th className="w-10 px-4 py-2.5">#</th>
                      <th className="px-2 py-2.5">{t.colPlayer}</th>
                      <th className="w-16 px-2 py-2.5">{t.colGender}</th>
                      <th className="w-32 px-2 py-2.5">{t.colAge}</th>
                      <th className="px-4 py-2.5">{t.colCategory}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1c202c]">
                    {inspectorPlayers.map((p, idx) => {
                      const matched = playerAssignments.map.get(p.id) ?? [];
                      return (
                        <tr
                          key={p.id}
                          className="h-11 transition-colors hover:bg-[#141720]/75"
                        >
                          <td className="px-4 font-mono tabular-nums text-[#52525b]">
                            {idx + 1}
                          </td>
                          <td className="px-2 font-medium text-[#f4f4f5]">{p.name}</td>
                          <td className="px-2 font-mono text-[#8b90a3]">
                            {t.gendersShort[p.gender]}
                          </td>
                          <td className="px-2">
                            <div className="inline-flex items-center gap-1 rounded border border-[#232634] bg-[#0f1117] p-0.5">
                              <button
                                type="button"
                                aria-label="-1"
                                onClick={() => handleUpdatePlayerAge(p.id, p.age - 1)}
                                className="flex h-6 w-6 items-center justify-center rounded text-[#8b90a3] hover:bg-[#232634] hover:text-white"
                              >
                                <ChevronLeft className="h-3.5 w-3.5" />
                              </button>
                              <input
                                type="number"
                                min={0}
                                max={120}
                                value={p.age}
                                onChange={(e) =>
                                  handleUpdatePlayerAge(p.id, parseInt(e.target.value, 10) || 0)
                                }
                                className="w-9 bg-transparent text-center font-mono text-xs font-semibold tabular-nums text-white outline-none"
                              />
                              <button
                                type="button"
                                aria-label="+1"
                                onClick={() => handleUpdatePlayerAge(p.id, p.age + 1)}
                                className="flex h-6 w-6 items-center justify-center rounded text-[#8b90a3] hover:bg-[#232634] hover:text-white"
                              >
                                <ChevronRight className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                          <td className="px-4">
                            {matched.length === 0 ? (
                              <span className="font-medium text-amber-400">
                                {t.unassignedTag}
                              </span>
                            ) : matched.length === 1 ? (
                              <span className="font-medium" style={{ color: matched[0].color }}>
                                {matched[0].name}
                              </span>
                            ) : (
                              <span className="font-medium text-rose-400" title={matched.map((m) => m.name).join(', ')}>
                                {t.overlapTag(matched.length)} · {matched.map((m) => m.name).join(', ')}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Launch Category Preview Drawer */}
      {launchPreviewCategory && (() => {
        const stat = categoryStats.get(launchPreviewCategory.id) ?? { count: 0, pct: 0, players: [] };
        const plan = computeGroupPlan(launchPreviewCategory.rules, stat.count, lang);
        const existingGroupsCount = groups.filter((g) => g.categoryId === launchPreviewCategory.id).length;
        return (
          <div className="fixed inset-0 z-50 flex justify-end">
            <div
              onClick={() => setLaunchPreviewId(null)}
              className="fixed inset-0 bg-black/70 backdrop-blur-xs"
            />
            <aside className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-[#232634] bg-[#090a0f]">
              <div className="flex items-start justify-between gap-4 border-b border-[#232634] px-6 py-5">
                <div>
                  <p className="text-[11px] font-medium text-[#7c8194]">{t.previewTitle}</p>
                  <h2 className="mt-1 font-['Archivo'] text-xl font-bold text-white">
                    {launchPreviewCategory.name}
                  </h2>
                  <p className="mt-0.5 text-xs tabular-nums text-[#8b90a3]">
                    {launchPreviewCategory.minAge}–{launchPreviewCategory.maxAge} {t.yearsSuffix} ·{' '}
                    {t.genders[launchPreviewCategory.gender]} · {stat.count}{' '}
                    {formatPlayersCount(stat.count, lang)}
                  </p>
                  <p className="mt-1 text-[11px] text-[#7c8194]">
                    {formatRulesSummary(launchPreviewCategory.rules, lang)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setLaunchPreviewId(null)}
                  aria-label={t.close}
                  className="rounded-md p-1.5 text-[#8b90a3] hover:bg-[#232634] hover:text-white"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto px-6 py-5">
                <div className="grid grid-cols-3 gap-3 border-b border-[#232634] pb-5">
                  <div className="rounded-md border border-[#232634] bg-[#141720] p-3">
                    <div className="font-['Archivo'] text-2xl font-bold tabular-nums text-white">
                      {plan.groupCount}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#7c8194]">{t.previewGroups}</div>
                  </div>
                  <div className="rounded-md border border-[#232634] bg-[#141720] p-3">
                    <div className="font-['Archivo'] text-2xl font-bold tabular-nums text-white">
                      {plan.totalMatches}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#7c8194]">{t.previewMatches}</div>
                  </div>
                  <div className="rounded-md border border-[#232634] bg-[#141720] p-3">
                    <div className="font-['Archivo'] text-2xl font-bold tabular-nums text-[#ff6b1a]">
                      {launchPreviewCategory.rules.playoffEnabled ? plan.qualifiersCount : '—'}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#7c8194]">{t.previewQualifiers}</div>
                  </div>
                </div>

                {/* Atomic Lock Notice */}
                <div className="mt-4 flex items-start gap-2.5 rounded-md border border-[#232634] bg-[#0f1117] p-3 text-xs text-[#8b90a3]">
                  <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[#ff6b1a]" />
                  <span>
                    {lang === 'sk'
                      ? `Spustenie zamkne registráciu, uloží snímku súpisky (${stat.count} hráčov) a ${existingGroupsCount > 0 ? `zachová existujúcich ${existingGroupsCount} skupín.` : `vygeneruje ${plan.groupCount} skupín podľa pravidiel.`}`
                      : `Starting locks registration, snapshots the roster (${stat.count} players), and ${existingGroupsCount > 0 ? `validates ${existingGroupsCount} existing group(s).` : `generates ${plan.groupCount} group(s) from rules.`}`}
                  </span>
                </div>

                {plan.warnings.length > 0 && (
                  <div className="mt-3 space-y-1 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
                    {plan.warnings.map((w, i) => (
                      <div key={i} className="flex items-start gap-1.5">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                        <span>{w}</span>
                      </div>
                    ))}
                  </div>
                )}

                {(() => {
                  const seedRows = buildSeedPreviewRows(
                    stat.players,
                    plan,
                    launchPreviewCategory.rules,
                    launchPreviewCategory.seedOrder
                  );
                  const seededRows = seedRows.filter((r) => r.seed !== null);
                  const unseededRows = seedRows.filter((r) => r.seed === null);

                  return (
                    <>
                      <div className="mt-5 flex items-center justify-between gap-2">
                        <div>
                          <h3 className="text-xs font-semibold text-[#e4e4e7]">
                            {lang === 'sk'
                              ? `Nasadení hráči (${seededRows.length})`
                              : `Seeded players (${seededRows.length})`}
                          </h3>
                          <p className="mt-0.5 text-[11px] text-[#7c8194]">
                            {lang === 'sk'
                              ? 'Kliknite na hráča pre pridanie/odstránenie nasadenia. Ostatní idú náhodne.'
                              : 'Click any player to toggle seeding. Unseeded players are drawn randomly.'}
                          </p>
                        </div>
                        {seededRows.length > 0 && (
                          <button
                            type="button"
                            onClick={() => handleResetSeedOrder(launchPreviewCategory.id)}
                            className="shrink-0 text-[11px] font-medium text-[#8b90a3] underline-offset-2 hover:text-white hover:underline"
                          >
                            {lang === 'sk' ? 'Zrušiť nasadenia' : 'Clear seeds'}
                          </button>
                        )}
                      </div>

                      {stat.players.length === 0 ? (
                        <p className="mt-3 rounded-md border border-dashed border-[#232634] p-4 text-xs text-[#7c8194]">
                          {t.previewEmpty}
                        </p>
                      ) : (
                        <>
                          {/* Explicit Seeded Players List */}
                          {seededRows.length > 0 ? (
                            <ul className="mt-3 divide-y divide-[#1c202c] rounded-md border border-[#ff6b1a]/35 bg-[#0f1117]">
                              {seededRows.map((row, idx) => {
                                const isDragging = seedDragPlayerId === row.player.id;
                                const isDragOver =
                                  seedDragOverPlayerId === row.player.id &&
                                  seedDragPlayerId !== row.player.id;

                                return (
                                  <li
                                    key={row.player.id}
                                    draggable
                                    onDragStart={(e) => {
                                      setSeedDragPlayerId(row.player.id);
                                      e.dataTransfer.effectAllowed = 'move';
                                      e.dataTransfer.setData('text/plain', String(row.player.id));
                                    }}
                                    onDragEnd={() => {
                                      setSeedDragPlayerId(null);
                                      setSeedDragOverPlayerId(null);
                                    }}
                                    onDragOver={(e) => {
                                      e.preventDefault();
                                      e.dataTransfer.dropEffect = 'move';
                                      if (seedDragOverPlayerId !== row.player.id) {
                                        setSeedDragOverPlayerId(row.player.id);
                                      }
                                    }}
                                    onDragLeave={() => {
                                      if (seedDragOverPlayerId === row.player.id) {
                                        setSeedDragOverPlayerId(null);
                                      }
                                    }}
                                    onDrop={(e) => {
                                      e.preventDefault();
                                      if (seedDragPlayerId !== null) {
                                        handleReorderSeed(
                                          launchPreviewCategory.id,
                                          seedDragPlayerId,
                                          row.player.id
                                        );
                                      }
                                      setSeedDragPlayerId(null);
                                      setSeedDragOverPlayerId(null);
                                    }}
                                    onClick={() => handleToggleSeed(launchPreviewCategory.id, row.player.id)}
                                    title={lang === 'sk' ? 'Kliknite pre odstránenie nasadenia' : 'Click to remove seed'}
                                    className={`flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-xs transition-colors ${
                                      isDragging
                                        ? 'bg-[#ff6b1a]/10 opacity-45'
                                        : isDragOver
                                          ? 'bg-[#ff6b1a]/15 ring-1 ring-inset ring-[#ff6b1a]/70'
                                          : 'hover:bg-[#141720]'
                                    }`}
                                  >
                                    <div className="flex min-w-0 items-center gap-2">
                                      <GripVertical className="h-3.5 w-3.5 shrink-0 cursor-grab text-[#52525b] active:cursor-grabbing" />
                                      <span
                                        className={`inline-flex h-5 min-w-[28px] shrink-0 items-center justify-center rounded border px-1 font-mono text-[10px] font-bold tabular-nums ${
                                          row.isTopSeed
                                            ? 'border-[#ff6b1a]/55 bg-[#ff6b1a]/15 text-[#fdba74]'
                                            : 'border-[#232634] bg-[#090a0f] text-[#e4e4e7]'
                                        }`}
                                      >
                                        #{row.seed}
                                      </span>
                                      <div className="min-w-0">
                                        <div className="truncate font-medium text-[#f4f4f5]">
                                          {row.player.name}
                                        </div>
                                        <div className="font-mono text-[10px] tabular-nums text-[#7c8194]">
                                          {row.player.age} {t.yearsShort} · {t.gendersShort[row.player.gender]}
                                        </div>
                                      </div>
                                    </div>

                                    <div className="flex shrink-0 items-center gap-1.5">
                                      {row.groupLetter ? (
                                        <span
                                          className={`whitespace-nowrap rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                                            row.isTopSeed
                                              ? 'border-[#ff6b1a]/45 bg-[#ff6b1a]/10 text-[#fdba74]'
                                              : 'border-[#232634] bg-[#090a0f] text-[#d4d4d8]'
                                          }`}
                                        >
                                          {lang === 'sk' ? `Sk. ${row.groupLetter}` : `Gr. ${row.groupLetter}`}
                                        </span>
                                      ) : (
                                        <span className="whitespace-nowrap rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-300">
                                          {lang === 'sk' ? 'Neprir.' : 'Unass.'}
                                        </span>
                                      )}

                                      <div className="flex flex-col" onClick={(e) => e.stopPropagation()}>
                                        <button
                                          type="button"
                                          disabled={idx === 0}
                                          aria-label={lang === 'sk' ? 'Posunúť vyššie' : 'Move seed up'}
                                          onClick={() => handleMoveSeed(launchPreviewCategory.id, row.player.id, 'up')}
                                          className="rounded p-0.5 text-[#7c8194] hover:bg-[#232634] hover:text-white disabled:opacity-25"
                                        >
                                          <ChevronUp className="h-3 w-3" />
                                        </button>
                                        <button
                                          type="button"
                                          disabled={idx === seededRows.length - 1}
                                          aria-label={lang === 'sk' ? 'Posunúť nižšie' : 'Move seed down'}
                                          onClick={() => handleMoveSeed(launchPreviewCategory.id, row.player.id, 'down')}
                                          className="rounded p-0.5 text-[#7c8194] hover:bg-[#232634] hover:text-white disabled:opacity-25"
                                        >
                                          <ChevronDown className="h-3 w-3" />
                                        </button>
                                      </div>

                                      <button
                                        type="button"
                                        aria-label={lang === 'sk' ? 'Odstrániť nasadenie' : 'Remove seed'}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleToggleSeed(launchPreviewCategory.id, row.player.id);
                                        }}
                                        className="rounded p-1 text-[#7c8194] hover:bg-rose-500/15 hover:text-rose-400"
                                      >
                                        <X className="h-3 w-3" />
                                      </button>
                                    </div>
                                  </li>
                                );
                              })}
                            </ul>
                          ) : (
                            <p className="mt-3 rounded-md border border-dashed border-[#232634] px-3.5 py-3 text-[11px] text-[#7c8194]">
                              {lang === 'sk'
                                ? 'Zatiaľ nie sú vybraní žiadni nasadení hráči — všetci budú rozdelení náhodne.'
                                : 'No seeded players selected yet — everyone will be assigned randomly.'}
                            </p>
                          )}

                          {/* Unseeded / Random Draw Pool */}
                          {unseededRows.length > 0 && (
                            <>
                              <div className="mt-5 flex items-center justify-between">
                                <h4 className="text-xs font-semibold text-[#8b90a3]">
                                  {lang === 'sk'
                                    ? `Náhodný žreb (${unseededRows.length})`
                                    : `Random draw (${unseededRows.length})`}
                                </h4>
                                <span className="text-[10px] text-[#7c8194]">
                                  {lang === 'sk' ? 'Bez nasadenia' : 'Unseeded'}
                                </span>
                              </div>
                              <ul className="mt-2 divide-y divide-[#1c202c] rounded-md border border-[#232634] bg-[#0f1117]">
                                {unseededRows.map((row) => (
                                  <li
                                    key={row.player.id}
                                    onClick={() => handleToggleSeed(launchPreviewCategory.id, row.player.id)}
                                    className="group/unseed flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-xs transition-colors hover:bg-[#141720]"
                                  >
                                    <div className="flex min-w-0 items-center gap-2">
                                      <span className="inline-flex h-5 w-7 shrink-0 items-center justify-center rounded border border-[#232634] bg-[#090a0f] font-mono text-[10px] text-[#52525b] group-hover/unseed:border-[#ff6b1a]/50 group-hover/unseed:text-[#fdba74]">
                                        —
                                      </span>
                                      <div className="min-w-0">
                                        <div className="truncate font-medium text-[#e4e4e7]">
                                          {row.player.name}
                                        </div>
                                        <div className="font-mono text-[10px] tabular-nums text-[#7c8194]">
                                          {row.player.age} {t.yearsShort} · {t.gendersShort[row.player.gender]}
                                        </div>
                                      </div>
                                    </div>

                                    <span className="inline-flex shrink-0 items-center gap-1 rounded border border-[#232634] bg-[#090a0f] px-2 py-0.5 text-[10px] font-medium text-[#8b90a3] transition-colors group-hover/unseed:border-[#ff6b1a]/60 group-hover/unseed:bg-[#ff6b1a]/10 group-hover/unseed:text-[#fdba74]">
                                      <Plus className="h-2.5 w-2.5" />
                                      <span>{lang === 'sk' ? 'Nasadiť' : 'Seed'}</span>
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            </>
                          )}
                        </>
                      )}
                    </>
                  );
                })()}
              </div>

              <div className="flex items-center gap-2 border-t border-[#232634] bg-[#0f1117] px-6 py-4">
                <button
                  type="button"
                  onClick={() => setLaunchPreviewId(null)}
                  className="h-10 flex-1 rounded-md border border-[#232634] text-sm font-medium text-[#d4d4d8] hover:bg-[#141720]"
                >
                  {t.close}
                </button>
                <button
                  type="button"
                  onClick={() => handleStartCategory(launchPreviewCategory.id)}
                  className="h-10 flex-[1.6] rounded-md bg-[#ff6b1a] text-sm font-semibold text-[#090a0f] transition-colors hover:bg-[#ff7f38]"
                >
                  {t.previewStartBtn}
                </button>
              </div>
            </aside>
          </div>
        );
      })()}

      {/* Category Rules Modal */}
      {rulesModalCategoryId && (() => {
        const target = categories.find((c) => c.id === rulesModalCategoryId);
        if (!target) return null;
        const stat = categoryStats.get(target.id);
        const catGroups = groups.filter((g) => g.categoryId === target.id);
        return (
          <RulesModal
            category={target}
            playerCount={stat?.count ?? 0}
            hasRecordedMatches={countCategoryRecordedMatches(catGroups) > 0}
            lang={lang}
            onSave={handleSaveRules}
            onClose={() => setRulesModalCategoryId(null)}
          />
        );
      })()}

      {/* Admin Override Modal for Reopening Registration after Matches / Play-off */}
      {reopenOverrideCategoryId && (() => {
        const target = categories.find((c) => c.id === reopenOverrideCategoryId);
        if (!target) return null;
        const catGroups = groups.filter((g) => g.categoryId === target.id);
        const check = canReopenRegistration(target, catGroups, lang);
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div
              onClick={() => setReopenOverrideCategoryId(null)}
              className="fixed inset-0 bg-black/75 backdrop-blur-xs"
            />
            <div className="relative z-10 w-full max-w-md rounded-lg border border-amber-500/45 bg-[#090a0f] p-6 shadow-2xl">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-amber-500/15 text-amber-400">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="font-['Archivo'] text-base font-bold text-white">
                    {lang === 'sk'
                      ? 'Správcovské odomknutie kategórie'
                      : 'Admin Override: Reopen Registration'}
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-[#8b90a3]">
                    {check.reason}
                  </p>
                </div>
              </div>

              <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  onClick={() => setReopenOverrideCategoryId(null)}
                  className="h-9 rounded-md border border-[#232634] px-3.5 text-xs font-medium text-[#d4d4d8] hover:bg-[#141720]"
                >
                  {t.cancel}
                </button>
                <button
                  type="button"
                  onClick={() => handleConfirmReopen(target.id, false)}
                  className="h-9 rounded-md border border-amber-500/50 bg-amber-500/15 px-3.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/25"
                >
                  {lang === 'sk' ? 'Odomknúť (ponechať skupiny)' : 'Unlock (keep groups)'}
                </button>
                <button
                  type="button"
                  onClick={() => handleConfirmReopen(target.id, true)}
                  className="h-9 rounded-md bg-rose-600 px-3.5 text-xs font-semibold text-white hover:bg-rose-500"
                >
                  {lang === 'sk' ? 'Resetovať skupiny a odomknúť' : 'Reset groups & unlock'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Toast Notifications */}
      <div className="pointer-events-none fixed bottom-5 right-5 z-50 flex flex-col gap-2">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`pointer-events-auto flex items-center gap-2.5 rounded-md border bg-[#141720] px-4 py-2.5 text-xs font-medium text-white shadow-xl ${
              toast.tone === 'emerald'
                ? 'border-emerald-500/45'
                : toast.tone === 'amber'
                  ? 'border-amber-500/45'
                  : toast.tone === 'rose'
                    ? 'border-rose-500/45'
                    : 'border-[#ff6b1a]/55'
            }`}
          >
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                toast.tone === 'emerald'
                  ? 'bg-emerald-400'
                  : toast.tone === 'amber'
                    ? 'bg-amber-400'
                    : toast.tone === 'rose'
                      ? 'bg-rose-400'
                      : 'bg-[#ff6b1a]'
              }`}
            />
            <span>{toast.title}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
