/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { z } from 'zod';

export const langSchema = z.enum(['sk', 'en']);
export const genderSchema = z.enum(['M', 'F']);
export const categoryGenderSchema = z.enum(['all', 'M', 'F']);
export const boundaryModeSchema = z.enum(['linked', 'free']);
export const categoryStageSchema = z.enum([
  'registration',
  'started',
  'groups',
  'playoff',
  'done',
]);
export const playerStatusSchema = z.enum(['active', 'pending', 'withdrawn']);
export const playerSourceSchema = z.enum(['admin', 'online', 'import']);
export const groupSizingModeSchema = z.enum(['auto', 'fixed_count', 'fixed_size']);
export const bracketFormatSchema = z.enum(['single_elim', 'double_elim', 'top_4']);

export const tableItemSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(80),
});

export const tournamentMetaSchema = z.object({
  name: z.string().min(1).max(160),
  location: z.string().max(160),
  date: z.string().max(32),
  status: z.enum(['draft', 'live', 'done']),
  tables: z.array(tableItemSchema).min(1).max(64),
});

export const playerInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  age: z.number().int().min(0).max(120),
  gender: genderSchema,
  status: playerStatusSchema.optional().default('active'),
  source: playerSourceSchema.optional().default('admin'),
  manualCategoryId: z.string().max(100).nullable().optional().default(null),
});

export const playerSchema = playerInputSchema.extend({
  id: z.number().int().positive(),
});

export const playerPatchSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  age: z.number().int().min(0).max(120).optional(),
  gender: genderSchema.optional(),
  status: playerStatusSchema.optional(),
  source: playerSourceSchema.optional(),
  manualCategoryId: z.string().max(100).nullable().optional(),
});

export const bulkImportPlayersSchema = z.object({
  players: z.array(playerInputSchema).min(1).max(500),
});

export const bulkStatusSchema = z.object({
  playerIds: z.array(z.number().int().positive()).min(1).max(1000),
  status: playerStatusSchema,
});

export const bulkDeleteSchema = z.object({
  playerIds: z.array(z.number().int().positive()).min(1).max(1000),
});

export const categoryRulesSchema = z.object({
  playoffEnabled: z.boolean(),
  qualifiersPerGroup: z.number().int().min(1).max(8),
  bracketFormat: bracketFormatSchema,
  sizingMode: groupSizingModeSchema,
  targetGroupSize: z.number().int().min(2).max(16),
  minGroupSize: z.number().int().min(2).max(16),
  maxGroupSize: z.number().int().min(2).max(16),
  fixedGroupCount: z.number().int().min(1).max(64),
  fixedGroupSize: z.number().int().min(2).max(16),
});

export const categoryCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  minAge: z.number().int().min(0).max(120),
  maxAge: z.number().int().min(0).max(120),
  gender: categoryGenderSchema,
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().default('#ff6b1a'),
  rules: categoryRulesSchema.optional(),
});

export const categorySchema = z.object({
  id: z.string().min(1).max(100),
  name: z.string().min(1).max(120),
  minAge: z.number().int().min(0).max(120),
  maxAge: z.number().int().min(0).max(120),
  gender: categoryGenderSchema,
  color: z.string().min(4).max(20),
  stage: categoryStageSchema,
  rules: categoryRulesSchema,
  registrationLocked: z.boolean(),
  lockedAt: z.string().nullable(),
  snapshotPlayerIds: z.array(z.number().int().positive()).nullable(),
  seedOrder: z.array(z.number().int().positive()).optional(),
  playoffGenerated: z.boolean(),
});

export const groupPlayerSlotSchema = z.object({
  playerId: z.number().int().positive(),
  name: z.string().min(1).max(120),
  age: z.number().int().min(0).max(120),
  gender: genderSchema,
  pinned: z.boolean(),
  preAssigned: z.boolean(),
  seed: z.number().int().positive().optional(),
});

export const bergerMatchSchema = z.object({
  id: z.string().min(1).max(160),
  groupId: z.string().min(1).max(120),
  round: z.number().int().positive(),
  homeId: z.number().int().positive(),
  awayId: z.number().int().positive(),
  homeScore: z.number().int().min(0).max(99).nullable(),
  awayScore: z.number().int().min(0).max(99).nullable(),
  status: z.enum(['scheduled', 'completed']),
});

export const tournamentGroupSchema = z.object({
  id: z.string().min(1).max(120),
  categoryId: z.string().min(1).max(100),
  name: z.string().min(1).max(120),
  index: z.number().int().min(0).max(200),
  targetSize: z.number().int().min(1).max(64),
  players: z.array(groupPlayerSlotSchema).max(64),
  isPinned: z.boolean(),
  isLocked: z.boolean(),
  matches: z.array(bergerMatchSchema).max(500),
});

export const tournamentStateSchema = z.object({
  lang: langSchema,
  seed: z.number().int().min(1).max(1_000_000),
  players: z.array(playerSchema).max(2000),
  categories: z.array(categorySchema).max(200),
  groups: z.array(tournamentGroupSchema).max(500),
  unassignedByCategory: z.record(z.string(), z.array(z.number().int().positive())),
  maxTimelineAge: z.number().int().min(20).max(120),
  boundaryMode: boundaryModeSchema,
  tournamentMeta: tournamentMetaSchema,
});

export const movePlayerSchema = z.object({
  fromGroupId: z.string().min(1).max(120),
  toGroupId: z.string().min(1).max(120),
  playerId: z.number().int().positive(),
});

export const swapPlayersSchema = z.object({
  groupAId: z.string().min(1).max(120),
  playerAId: z.number().int().positive(),
  groupBId: z.string().min(1).max(120),
  playerBId: z.number().int().positive(),
});

export const matchScoreSchema = z.object({
  homeScore: z.number().int().min(0).max(99),
  awayScore: z.number().int().min(0).max(99),
});

export const generateGroupsOptionsSchema = z.object({
  seedOrder: z.array(z.number().int().positive()).optional(),
});
