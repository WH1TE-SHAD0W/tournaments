import { z } from 'zod';

export const registrationSettingsSchema = z.object({
  playerCap: z.number().int().positive().optional().nullable(),
  waitlistEnabled: z.boolean().optional(),
  approvalMode: z.boolean().optional(),
  phoneRequired: z.boolean().optional(),
  emailRequired: z.boolean().optional(),
});

export const matchFormatsSchema = z.object({
  group: z.union([z.literal(3), z.literal(5), z.literal(7)]).default(3),
  playoffRounds: z.record(z.string(), z.union([z.literal(3), z.literal(5), z.literal(7)])).optional().default({}),
});

export const standingsPointsSchema = z.object({
  winPoints: z.number().int().min(0).default(2),
  playedLossPoints: z.number().int().min(0).default(1),
  walkoverLossPoints: z.number().int().min(0).default(0),
});

export const rankingCriterionEnum = z.enum(['matches_won', 'set_diff', 'point_diff', 'head_to_head']);

export const tournamentSettingsSchema = registrationSettingsSchema.extend({
  matchFormats: matchFormatsSchema.optional(),
  standingsPoints: standingsPointsSchema.optional().default({ winPoints: 2, playedLossPoints: 1, walkoverLossPoints: 0 }),
  tiebreakOrder: z.array(rankingCriterionEnum).optional().default(['matches_won', 'set_diff', 'point_diff', 'head_to_head']),
  targetGroupSize: z.number().int().min(2).optional(),
  groupCount: z.number().int().optional(),
}).passthrough();

export const updateTournamentSchema = z.object({
  name: z.string().min(1).optional(),
  date: z.string().min(1).optional(),
  venue: z.string().min(1).optional(),
  status: z.enum(['Draft', 'Running', 'Completed']).optional(),
  settings: z.union([
    z.string().refine((val) => {
      try {
        const parsed = JSON.parse(val);
        tournamentSettingsSchema.parse(parsed);
        return true;
      } catch {
        return false;
      }
    }, { message: 'Invalid settings JSON or standingsPoints/tiebreakOrder' }),
    tournamentSettingsSchema.transform((val) => JSON.stringify(val)),
  ]).optional(),
  registrationKeyHash: z.string().optional(),
  registrationAction: z.enum(['open', 'close'], {
    message: "registrationAction must be 'open' or 'close'",
  }).optional(),
  refereePin: z.string().regex(/^\d{4,8}$/, 'PIN must be 4 to 8 digits').optional(),
  refereePinHash: z.string().optional(),
  pinVersion: z.number().int().positive().optional(),
});

export type UpdateTournamentInput = z.infer<typeof updateTournamentSchema>;
