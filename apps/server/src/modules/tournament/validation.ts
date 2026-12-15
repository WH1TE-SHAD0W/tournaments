import { z } from 'zod';

export const registrationSettingsSchema = z.object({
  playerCap: z.number().int().positive().optional().nullable(),
  waitlistEnabled: z.boolean().optional(),
  approvalMode: z.boolean().optional(),
  phoneRequired: z.boolean().optional(),
  emailRequired: z.boolean().optional(),
});

export const updateTournamentSchema = z.object({
  name: z.string().min(1).optional(),
  date: z.string().min(1).optional(),
  venue: z.string().min(1).optional(),
  status: z.enum(['Draft', 'Running', 'Completed']).optional(),
  settings: z.union([z.string(), registrationSettingsSchema]).optional(),
  registrationKeyHash: z.string().optional(),
  registrationAction: z.enum(['open', 'close'], {
    message: "registrationAction must be 'open' or 'close'",
  }).optional(),
  refereePin: z.string().regex(/^\d{4,8}$/, 'PIN must be 4 to 8 digits').optional(),
  refereePinHash: z.string().optional(),
  pinVersion: z.number().int().positive().optional(),
});

export type UpdateTournamentInput = z.infer<typeof updateTournamentSchema>;
