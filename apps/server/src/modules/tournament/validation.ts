import { z } from 'zod';

/** Table queue depth (TAB-002 AC1, TAB-003 AC1): matches each table's queue holds; default 3. */
export const DEFAULT_QUEUE_DEPTH = 3;
export const MIN_QUEUE_DEPTH = 1;
export const MAX_QUEUE_DEPTH = 10;
const queueDepthSchema = z.number().int().min(MIN_QUEUE_DEPTH).max(MAX_QUEUE_DEPTH);

/** Reads the queue depth from the stored settings JSON; a missing, broken or out-of-range value gives the default. */
export function resolveQueueDepth(settingsJson: string | null | undefined): number {
  try {
    const parsed: unknown = JSON.parse(settingsJson ?? '{}');
    if (parsed && typeof parsed === 'object') {
      const result = queueDepthSchema.safeParse((parsed as Record<string, unknown>).queueDepth);
      if (result.success) return result.data;
    }
  } catch {
    // fall through to the default
  }
  return DEFAULT_QUEUE_DEPTH;
}

/** No-show timer (SCO-011 AC1): minutes after a match is called before the referee is prompted for a walkover; default 10. */
export const DEFAULT_NO_SHOW_MINUTES = 10;
export const MIN_NO_SHOW_MINUTES = 1;
export const MAX_NO_SHOW_MINUTES = 60;
const noShowMinutesSchema = z.number().int().min(MIN_NO_SHOW_MINUTES).max(MAX_NO_SHOW_MINUTES);

/** Reads the no-show timer from the stored settings JSON; a missing, broken or out-of-range value gives the default. */
export function resolveNoShowMinutes(settingsJson: string | null | undefined): number {
  try {
    const parsed: unknown = JSON.parse(settingsJson ?? '{}');
    if (parsed && typeof parsed === 'object') {
      const result = noShowMinutesSchema.safeParse((parsed as Record<string, unknown>).noShowMinutes);
      if (result.success) return result.data;
    }
  } catch {
    // fall through to the default
  }
  return DEFAULT_NO_SHOW_MINUTES;
}

export const registrationSettingsSchema = z.object({
  playerCap: z.number().int().positive().optional().nullable(),
  waitlistEnabled: z.boolean().optional(),
  approvalMode: z.boolean().optional(),
  phoneEnabled: z.boolean().optional(),
  emailEnabled: z.boolean().optional(),
});

/** REG-002 AC1: which optional contact fields the registration form shows; both off unless stored as true. */
export function resolveContactFields(settingsJson: string | null | undefined): { phone: boolean; email: boolean } {
  try {
    const parsed: unknown = JSON.parse(settingsJson ?? '{}');
    if (parsed && typeof parsed === 'object') {
      const record = parsed as Record<string, unknown>;
      return { phone: record.phoneEnabled === true, email: record.emailEnabled === true };
    }
  } catch {
    // fall through to both off
  }
  return { phone: false, email: false };
}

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
  queueDepth: z.number().int().min(MIN_QUEUE_DEPTH).max(MAX_QUEUE_DEPTH).optional(),
  noShowMinutes: noShowMinutesSchema.optional(),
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
