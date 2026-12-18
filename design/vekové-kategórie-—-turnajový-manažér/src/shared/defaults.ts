/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  BoundaryMode,
  Category,
  CategoryGender,
  CategoryRules,
  CategoryStage,
  Gender,
  Lang,
  Player,
  TournamentGroup,
  buildGroupsForCategory,
  createDefaultRules,
} from '../types/tournament';

export interface TournamentMeta {
  name: string;
  location: string;
  date: string; // YYYY-MM-DD
  status: 'draft' | 'live' | 'done';
  tables: Array<{ id: string; name: string }>;
}

export interface TournamentState {
  lang: Lang;
  seed: number;
  players: Player[];
  categories: Category[];
  groups: TournamentGroup[];
  unassignedByCategory: Record<string, number[]>;
  maxTimelineAge: number;
  boundaryMode: BoundaryMode;
  tournamentMeta: TournamentMeta;
}

export const TOTAL_PLAYERS = 120;

export const DEFAULT_TOURNAMENT_META: TournamentMeta = {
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

export function generatePlayers(seed: number): Player[] {
  const rng = createRng(seed * 9973 + 4219);
  const players: Player[] = [];

  for (let i = 0; i < TOTAL_PLAYERS; i++) {
    const gender: Gender = rng() < 0.6 ? 'M' : 'F';
    const bucket = rng();
    let rawAge: number;
    if (bucket < 0.19) {
      rawAge = gaussianSample(rng, 13.5, 2.8);
    } else if (bucket < 0.56) {
      rawAge = gaussianSample(rng, 26.5, 4.9);
    } else if (bucket < 0.84) {
      rawAge = gaussianSample(rng, 44.0, 5.2);
    } else {
      rawAge = gaussianSample(rng, 62.5, 6.8);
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
      status: 'active',
      source: 'admin',
      manualCategoryId: null,
    });
  }

  return players;
}

export function getDefaultCategories(lang: Lang): Category[] {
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

export function playerMatchesCategory(p: Player, c: Category): boolean {
  if (p.status === 'withdrawn') return false;
  if (p.manualCategoryId) return p.manualCategoryId === c.id;
  return (
    p.age >= c.minAge &&
    p.age <= c.maxAge &&
    (c.gender === 'all' || c.gender === p.gender)
  );
}

export function seedInitialGroups(
  categories: Category[],
  players: Player[],
  lang: Lang
): { groups: TournamentGroup[]; unassigned: Record<string, number[]> } {
  const groups: TournamentGroup[] = [];
  const unassigned: Record<string, number[]> = {};

  for (const cat of categories) {
    if (cat.stage === 'registration' && cat.id !== 'cat-youth') continue;
    const active = players.filter((p) => playerMatchesCategory(p, cat));
    const res = buildGroupsForCategory(cat, active, [], 1, lang);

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

export function createInitialTournamentState(lang: Lang = 'sk', seed = 1): TournamentState {
  const players = generatePlayers(seed);
  const categories = getDefaultCategories(lang);
  const seeded = seedInitialGroups(categories, players, lang);
  return {
    lang,
    seed,
    players,
    categories,
    groups: seeded.groups,
    unassignedByCategory: seeded.unassigned,
    maxTimelineAge: 100,
    boundaryMode: 'linked',
    tournamentMeta: {
      ...DEFAULT_TOURNAMENT_META,
      tables: DEFAULT_TOURNAMENT_META.tables.map((t) => ({ ...t })),
    },
  };
}
