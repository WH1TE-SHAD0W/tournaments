import { z } from 'zod';
import { matchVersionSchema } from '../scoring/service.js';

/** An id from the client: not empty, not absurdly long, and never a NUL character (Postgres rejects it). */
const idSchema = z.string().min(1).max(64).refine((v) => !v.includes('\u0000'));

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

const toIndexSchema = z.number().int().min(0).max(1000);

/** Move, reorder or swap queued matches (TAB-004 AC1). Every named match carries the version the admin saw. */
export const queueChangeSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('move'),
    matchId: idSchema,
    version: matchVersionSchema,
    toTableId: idSchema,
    toIndex: toIndexSchema,
  }),
  z.object({
    kind: z.literal('reorder'),
    matchId: idSchema,
    version: matchVersionSchema,
    toIndex: toIndexSchema,
  }),
  z.object({
    kind: z.literal('swap'),
    matchId: idSchema,
    version: matchVersionSchema,
    otherMatchId: idSchema,
    otherVersion: matchVersionSchema,
  }),
]);

export type QueueChangeInput = z.infer<typeof queueChangeSchema>;
