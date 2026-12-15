import { z } from 'zod';

export const createTableSchema = z.object({
  id: z.string().min(1),
  tournamentId: z.string().min(1).default('current'),
  label: z.string().min(1, 'Table label is required'),
  status: z.enum(['free', 'in_play', 'out_of_service']).optional().default('free'),
});

export const updateTableSchema = z.object({
  label: z.string().min(1, 'Table label is required').optional(),
  status: z.enum(['free', 'in_play', 'out_of_service']).optional(),
});

export type CreateTableInput = z.infer<typeof createTableSchema>;
export type UpdateTableInput = z.infer<typeof updateTableSchema>;
