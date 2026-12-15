import { z } from 'zod';

export const updateTournamentSchema = z.object({
  name: z.string().min(1).optional(),
  date: z.string().min(1).optional(),
  venue: z.string().min(1).optional(),
  status: z.enum(['Draft', 'Running', 'Completed']).optional(),
  settings: z.string().optional(),
  registrationKeyHash: z.string().optional(),
  refereePinHash: z.string().optional(),
  pinVersion: z.number().int().positive().optional(),
});

export type UpdateTournamentInput = z.infer<typeof updateTournamentSchema>;
