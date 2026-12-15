import { z } from 'zod';

export const addPlayerSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(80, 'Name must be at most 80 characters'),
  age: z.number().int().min(4).max(100),
  sex: z.string().min(1),
  phone: z.string().optional().nullable(),
  email: z.string().email().optional().nullable(),
});

export const editPlayerSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(80, 'Name must be at most 80 characters').optional(),
  age: z.number().int().min(4).max(100).optional(),
  sex: z.string().min(1).optional(),
  phone: z.string().optional().nullable(),
  email: z.string().email().optional().nullable(),
  status: z.enum(['active', 'withdrawn', 'waitlist', 'pending']).optional(),
  divisionId: z.string().uuid().optional().nullable(),
});

export const importPreviewSchema = z.object({
  content: z.string().min(1, 'Content is required'),
});

export type AddPlayerInput = z.infer<typeof addPlayerSchema>;
export type EditPlayerInput = z.infer<typeof editPlayerSchema>;
export const playerIdParamSchema = z.object({
  id: z.string().uuid('Invalid player ID format'),
});

export type PlayerIdParam = z.infer<typeof playerIdParamSchema>;
