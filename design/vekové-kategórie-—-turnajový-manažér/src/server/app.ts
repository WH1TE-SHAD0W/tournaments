/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Hono } from 'hono';
import { secureHeaders } from 'hono/secure-headers';
import {
  Category,
  buildGroupsForCategory,
  buildPlayoffBracket,
  createDefaultRules,
  generateBergerSchedule,
  hasGroupStartedMatches,
} from '../types/tournament';
import { playerMatchesCategory } from '../shared/defaults';
import {
  bulkDeleteSchema,
  bulkImportPlayersSchema,
  bulkStatusSchema,
  categoryCreateSchema,
  categoryRulesSchema,
  generateGroupsOptionsSchema,
  langSchema,
  matchScoreSchema,
  movePlayerSchema,
  playerInputSchema,
  playerPatchSchema,
  swapPlayersSchema,
  tournamentMetaSchema,
  tournamentStateSchema,
} from './schemas';
import { getNextPlayerId, getStoreState, resetStoreState, setStoreState } from './store';

const api = new Hono()
  // Health check
  .get('/health', (c) => {
    return c.json({ ok: true, framework: 'hono', timestamp: new Date().toISOString() });
  })

  // Full tournament state
  .get('/state', (c) => {
    return c.json(getStoreState());
  })
  .put('/state', async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    const parsed = tournamentStateSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }
    const saved = setStoreState(parsed.data);
    return c.json({ ok: true, updatedAt: new Date().toISOString(), counts: {
      players: saved.players.length,
      categories: saved.categories.length,
      groups: saved.groups.length,
    }});
  })
  .post('/state/reset', async (c) => {
    let lang: 'sk' | 'en' = getStoreState().lang;
    try {
      const body = (await c.req.json()) as { lang?: unknown };
      const parsedLang = langSchema.safeParse(body?.lang);
      if (parsedLang.success) lang = parsedLang.data;
    } catch {
      // Optional body
    }
    return c.json(resetStoreState(lang, 1));
  })

  // Tournament metadata
  .patch('/tournament', async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    const parsed = tournamentMetaSchema.partial().safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }
    const current = getStoreState();
    const nextMeta = { ...current.tournamentMeta, ...parsed.data };
    setStoreState({ ...current, tournamentMeta: nextMeta });
    return c.json(nextMeta);
  })

  // Players CRUD & Bulk Operations
  .get('/players', (c) => {
    return c.json(getStoreState().players);
  })
  .post('/players', async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    const parsed = playerInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }
    const current = getStoreState();
    const created = { ...parsed.data, id: getNextPlayerId() };
    setStoreState({ ...current, players: [...current.players, created] });
    return c.json(created, 201);
  })
  .post('/players/import', async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    const parsed = bulkImportPlayersSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }
    const current = getStoreState();
    let nextId = getNextPlayerId();
    const added = parsed.data.players.map((p) => ({ ...p, id: nextId++ }));
    setStoreState({ ...current, players: [...current.players, ...added] });
    return c.json({ imported: added.length, players: added }, 201);
  })
  .post('/players/bulk-status', async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    const parsed = bulkStatusSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }
    const current = getStoreState();
    const idSet = new Set(parsed.data.playerIds);
    const players = current.players.map((p) =>
      idSet.has(p.id) ? { ...p, status: parsed.data.status } : p
    );
    setStoreState({ ...current, players });
    return c.json({ updated: idSet.size });
  })
  .post('/players/bulk-delete', async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    const parsed = bulkDeleteSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }
    const current = getStoreState();
    const idSet = new Set(parsed.data.playerIds);
    const players = current.players.filter((p) => !idSet.has(p.id));
    setStoreState({ ...current, players });
    return c.json({ deleted: current.players.length - players.length });
  })
  .patch('/players/:id', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'Invalid player id' }, 400);
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    const parsed = playerPatchSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }
    const current = getStoreState();
    const existing = current.players.find((p) => p.id === id);
    if (!existing) return c.json({ error: 'Player not found' }, 404);
    const updated = { ...existing, ...parsed.data };
    setStoreState({
      ...current,
      players: current.players.map((p) => (p.id === id ? updated : p)),
    });
    return c.json(updated);
  })
  .delete('/players/:id', (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'Invalid player id' }, 400);
    }
    const current = getStoreState();
    const exists = current.players.some((p) => p.id === id);
    if (!exists) return c.json({ error: 'Player not found' }, 404);
    setStoreState({
      ...current,
      players: current.players.filter((p) => p.id !== id),
    });
    return c.json({ deleted: id });
  })

  // Categories & Tournament Lifecycle
  .get('/categories', (c) => {
    return c.json(getStoreState().categories);
  })
  .post('/categories', async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    const parsed = categoryCreateSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }
    const minAge = Math.min(parsed.data.minAge, parsed.data.maxAge);
    const maxAge = Math.max(parsed.data.minAge, parsed.data.maxAge);
    const created: Category = {
      id: `cat-${Date.now()}`,
      name: parsed.data.name,
      minAge,
      maxAge,
      gender: parsed.data.gender,
      color: parsed.data.color,
      stage: 'registration',
      rules: parsed.data.rules ?? createDefaultRules(),
      registrationLocked: false,
      lockedAt: null,
      snapshotPlayerIds: null,
      playoffGenerated: false,
    };
    const current = getStoreState();
    setStoreState({ ...current, categories: [...current.categories, created] });
    return c.json(created, 201);
  })
  .patch('/categories/:id/rules', async (c) => {
    const id = c.req.param('id');
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    const parsed = categoryRulesSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }
    const current = getStoreState();
    const cat = current.categories.find((item) => item.id === id);
    if (!cat) return c.json({ error: 'Category not found' }, 404);
    if (cat.registrationLocked) {
      return c.json({ error: 'Cannot edit rules on a locked category' }, 409);
    }
    const updated: Category = { ...cat, rules: parsed.data };
    setStoreState({
      ...current,
      categories: current.categories.map((item) => (item.id === id ? updated : item)),
    });
    return c.json(updated);
  })
  .post('/categories/:id/generate-groups', async (c) => {
    const id = c.req.param('id');
    let seedOrder: number[] | undefined;
    try {
      const body = await c.req.json();
      const parsed = generateGroupsOptionsSchema.safeParse(body);
      if (parsed.success) seedOrder = parsed.data.seedOrder;
    } catch {
      // Optional body
    }
    const current = getStoreState();
    const cat = current.categories.find((item) => item.id === id);
    if (!cat) return c.json({ error: 'Category not found' }, 404);
    if (cat.registrationLocked) {
      return c.json({ error: 'Category registration is locked' }, 409);
    }
    const effectiveCat: Category = seedOrder ? { ...cat, seedOrder } : cat;
    const activePlayers = current.players.filter((p) => playerMatchesCategory(p, effectiveCat));
    const existingGroups = current.groups.filter((g) => g.categoryId === id);
    const result = buildGroupsForCategory(effectiveCat, activePlayers, existingGroups, current.seed, current.lang);

    const otherGroups = current.groups.filter((g) => g.categoryId !== id);
    const nextUnassigned = { ...current.unassignedByCategory };
    if (result.unassignedPlayerIds.length > 0) {
      nextUnassigned[id] = result.unassignedPlayerIds;
    } else {
      delete nextUnassigned[id];
    }

    setStoreState({
      ...current,
      categories: current.categories.map((item) => (item.id === id ? effectiveCat : item)),
      groups: [...otherGroups, ...result.groups],
      unassignedByCategory: nextUnassigned,
    });
    return c.json({ groups: result.groups, unassignedPlayerIds: result.unassignedPlayerIds, warnings: result.warnings });
  })
  .post('/categories/:id/start', (c) => {
    const id = c.req.param('id');
    const current = getStoreState();
    const cat = current.categories.find((item) => item.id === id);
    if (!cat) return c.json({ error: 'Category not found' }, 404);

    const activePlayers = current.players.filter((p) => playerMatchesCategory(p, cat));
    if (activePlayers.length < 2) {
      return c.json({ error: 'At least 2 active players are required to start a category' }, 400);
    }

    const existingGroups = current.groups.filter((g) => g.categoryId === id);
    let nextCategoryGroups = existingGroups;
    let nextUnassignedIds = current.unassignedByCategory[id] ?? [];

    if (existingGroups.length === 0) {
      const built = buildGroupsForCategory(cat, activePlayers, [], current.seed, current.lang);
      nextCategoryGroups = built.groups;
      nextUnassignedIds = built.unassignedPlayerIds;
    } else {
      nextCategoryGroups = existingGroups.map((g) =>
        hasGroupStartedMatches(g) ? { ...g, isLocked: true } : g
      );
    }

    const lockedCat: Category = {
      ...cat,
      registrationLocked: true,
      lockedAt: new Date().toISOString(),
      snapshotPlayerIds: activePlayers.map((p) => p.id),
      stage: 'groups',
    };

    const otherGroups = current.groups.filter((g) => g.categoryId !== id);
    const nextUnassigned = { ...current.unassignedByCategory };
    if (nextUnassignedIds.length > 0) nextUnassigned[id] = nextUnassignedIds;
    else delete nextUnassigned[id];

    setStoreState({
      ...current,
      categories: current.categories.map((item) => (item.id === id ? lockedCat : item)),
      groups: [...otherGroups, ...nextCategoryGroups],
      unassignedByCategory: nextUnassigned,
    });
    return c.json({ category: lockedCat, groups: nextCategoryGroups });
  })
  .post('/categories/:id/playoff', (c) => {
    const id = c.req.param('id');
    const current = getStoreState();
    const cat = current.categories.find((item) => item.id === id);
    if (!cat) return c.json({ error: 'Category not found' }, 404);
    if (!cat.rules.playoffEnabled) {
      return c.json({ error: 'Play-off is disabled for this category' }, 400);
    }
    const catGroups = current.groups.filter((g) => g.categoryId === id);
    const bracket = buildPlayoffBracket(cat, catGroups);
    const updated: Category = { ...cat, playoffGenerated: true, stage: 'playoff' };
    setStoreState({
      ...current,
      categories: current.categories.map((item) => (item.id === id ? updated : item)),
    });
    return c.json({ category: updated, bracket });
  })
  .delete('/categories/:id', (c) => {
    const id = c.req.param('id');
    const current = getStoreState();
    const cat = current.categories.find((item) => item.id === id);
    if (!cat) return c.json({ error: 'Category not found' }, 404);
    if (cat.registrationLocked) {
      return c.json({ error: 'Cannot delete a locked category' }, 409);
    }
    const nextUnassigned = { ...current.unassignedByCategory };
    delete nextUnassigned[id];
    setStoreState({
      ...current,
      categories: current.categories.filter((item) => item.id !== id),
      groups: current.groups.filter((g) => g.categoryId !== id),
      unassignedByCategory: nextUnassigned,
    });
    return c.json({ deleted: id });
  })

  // Groups & Match Scoring
  .get('/groups', (c) => {
    const categoryId = c.req.query('category');
    const groups = getStoreState().groups;
    return c.json(
      categoryId && categoryId !== 'all'
        ? groups.filter((g) => g.categoryId === categoryId)
        : groups
    );
  })
  .post('/groups/move-player', async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    const parsed = movePlayerSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }
    const { fromGroupId, toGroupId, playerId } = parsed.data;
    if (fromGroupId === toGroupId) return c.json({ ok: true });

    const current = getStoreState();
    const fromGroup = current.groups.find((g) => g.id === fromGroupId);
    const toGroup = current.groups.find((g) => g.id === toGroupId);
    if (!fromGroup || !toGroup) return c.json({ error: 'Group not found' }, 404);
    if (fromGroup.categoryId !== toGroup.categoryId) {
      return c.json({ error: 'Cross-category moves are not allowed' }, 400);
    }
    if (fromGroup.isLocked || toGroup.isLocked) {
      return c.json({ error: 'Cannot modify a locked group' }, 409);
    }
    const slot = fromGroup.players.find((p) => p.playerId === playerId);
    if (!slot) return c.json({ error: 'Player not found in source group' }, 404);

    const nextFromPlayers = fromGroup.players.filter((p) => p.playerId !== playerId);
    const nextToPlayers = [...toGroup.players, slot];
    const groups = current.groups.map((g) => {
      if (g.id === fromGroupId) {
        return { ...g, players: nextFromPlayers, matches: generateBergerSchedule(nextFromPlayers, g.id) };
      }
      if (g.id === toGroupId) {
        return { ...g, players: nextToPlayers, matches: generateBergerSchedule(nextToPlayers, g.id) };
      }
      return g;
    });
    setStoreState({ ...current, groups });
    return c.json({ ok: true });
  })
  .post('/groups/swap-players', async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    const parsed = swapPlayersSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }
    const { groupAId, playerAId, groupBId, playerBId } = parsed.data;
    const current = getStoreState();
    const gA = current.groups.find((g) => g.id === groupAId);
    const gB = current.groups.find((g) => g.id === groupBId);
    if (!gA || !gB) return c.json({ error: 'Group not found' }, 404);
    if (gA.categoryId !== gB.categoryId) {
      return c.json({ error: 'Cross-category swaps are not allowed' }, 400);
    }
    if (gA.isLocked || gB.isLocked) {
      return c.json({ error: 'Cannot modify a locked group' }, 409);
    }
    const slotA = gA.players.find((p) => p.playerId === playerAId);
    const slotB = gB.players.find((p) => p.playerId === playerBId);
    if (!slotA || !slotB) return c.json({ error: 'Player not found in group' }, 404);

    const groups = current.groups.map((g) => {
      if (groupAId === groupBId && g.id === groupAId) {
        const nextPlayers = g.players.map((p) => {
          if (p.playerId === playerAId) return slotB;
          if (p.playerId === playerBId) return slotA;
          return p;
        });
        return { ...g, players: nextPlayers };
      }
      if (g.id === groupAId) {
        const nextPlayers = g.players.map((p) => (p.playerId === playerAId ? slotB : p));
        return { ...g, players: nextPlayers, matches: generateBergerSchedule(nextPlayers, g.id) };
      }
      if (g.id === groupBId) {
        const nextPlayers = g.players.map((p) => (p.playerId === playerBId ? slotA : p));
        return { ...g, players: nextPlayers, matches: generateBergerSchedule(nextPlayers, g.id) };
      }
      return g;
    });
    setStoreState({ ...current, groups });
    return c.json({ ok: true });
  })
  .post('/groups/:groupId/matches/:matchId/score', async (c) => {
    const groupId = c.req.param('groupId');
    const matchId = c.req.param('matchId');
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }
    const parsed = matchScoreSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }
    const current = getStoreState();
    const group = current.groups.find((g) => g.id === groupId);
    if (!group) return c.json({ error: 'Group not found' }, 404);
    const match = group.matches.find((m) => m.id === matchId);
    if (!match) return c.json({ error: 'Match not found' }, 404);

    const groups = current.groups.map((g) => {
      if (g.id !== groupId) return g;
      return {
        ...g,
        isLocked: true,
        matches: g.matches.map((m) =>
          m.id === matchId
            ? {
                ...m,
                homeScore: parsed.data.homeScore,
                awayScore: parsed.data.awayScore,
                status: 'completed' as const,
              }
            : m
        ),
      };
    });
    setStoreState({ ...current, groups });
    return c.json({ ok: true });
  });

export const app = new Hono();

app.use(
  '/api/*',
  secureHeaders({
    xFrameOptions: false,
    xContentTypeOptions: 'nosniff',
    referrerPolicy: 'strict-origin-when-cross-origin',
  })
);

app.onError((err, c) => {
  console.error('[Hono API Error]', err.message);
  return c.json({ error: 'Internal server error' }, 500);
});

const routes = app.route('/api', api);

export type AppType = typeof routes;
