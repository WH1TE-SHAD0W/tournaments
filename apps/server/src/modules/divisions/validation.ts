import { z } from 'zod';

export const createDivisionSchema = z.object({
  id: z.string().min(1),
  tournamentId: z.string().min(1).default('current'),
  name: z.string().min(1),
  minAge: z.number().int().min(0).optional().default(0),
  maxAge: z.number().int().max(120).optional().default(120),
  sexRule: z.enum(['any', 'male', 'female']).optional().default('any'),
  groupSize: z.number().int().min(2).optional().default(4),
  groupCount: z.number().int().optional(),
  qualifiersCount: z.number().int().min(1).optional().default(2),
  bracketMode: z.enum(['single_elimination', 'double_elimination']).optional().default('single_elimination'),
  tieDecider: z.enum(['head_to_head', 'sets_diff', 'points_diff']).optional().default('head_to_head'),
  bestOfOverrides: z.string().optional().default('{}'),
  stage: z.enum(['pool', 'started', 'group_stage', 'playoffs', 'completed']).optional().default('pool'),
}).refine((data) => data.minAge <= data.maxAge, {
  message: 'minAge must be less than or equal to maxAge',
  path: ['minAge'],
});

export const updateDivisionSchema = z.object({
  name: z.string().min(1).optional(),
  minAge: z.number().int().min(0).optional(),
  maxAge: z.number().int().max(120).optional(),
  sexRule: z.enum(['any', 'male', 'female']).optional(),
  groupSize: z.number().int().min(2).optional(),
  groupCount: z.number().int().optional(),
  qualifiersCount: z.number().int().min(1).optional(),
  bracketMode: z.enum(['single_elimination', 'double_elimination']).optional(),
  tieDecider: z.enum(['head_to_head', 'sets_diff', 'points_diff']).optional(),
  bestOfOverrides: z.string().optional(),
  stage: z.enum(['pool', 'started', 'group_stage', 'playoffs', 'completed']).optional(),
});

export const updateDivisionStageSchema = z.object({
  stage: z.enum(['pool', 'started', 'group_stage', 'playoffs', 'completed']),
});

export type UpdateDivisionStageInput = z.infer<typeof updateDivisionStageSchema>;

export const runDrawSchema = z.object({
  seed: z.number().int().optional(),
});

export type RunDrawInput = z.infer<typeof runDrawSchema>;

export const mergeDivisionsSchema = z.object({
  sourceDivisionIds: z.array(z.string().min(1)).min(1),
  targetDivisionId: z.string().min(1),
});

export const splitDivisionSchema = z.object({
  sourceDivisionId: z.string().min(1),
  newDivision: createDivisionSchema,
  playerIds: z.array(z.string().min(1)).min(1),
});

export type CreateDivisionInput = z.infer<typeof createDivisionSchema>;
export type UpdateDivisionInput = z.infer<typeof updateDivisionSchema>;
export type MergeDivisionsInput = z.infer<typeof mergeDivisionsSchema>;
export type SplitDivisionInput = z.infer<typeof splitDivisionSchema>;
