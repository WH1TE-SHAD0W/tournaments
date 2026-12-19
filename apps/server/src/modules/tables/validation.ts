import { z } from 'zod';
import { matchVersionSchema } from '../scoring/service.js';

/** An id from the client: not empty, not absurdly long, and never a NUL character (Postgres rejects it). */
export const idSchema = z.string().min(1).max(64).refine((v) => !v.includes('\u0000'));

/**
 * The admin tables list on the old mount (no tournament in the path): an optional `tournamentId`; empty means the
 * current tournament, as before #1191. A NUL character is invalid input (Postgres refuses it).
 */
export const listTablesQuerySchema = z.object({
  tournamentId: z.string().refine((v) => !v.includes('\u0000')).optional(),
});

/** The table id in a path: never empty, never a NUL character. */
export const tableIdParamSchema = z.object({ id: idSchema });

/** A table label: trimmed, 1 to 40 characters. */
const labelSchema = z.string().trim().min(1).max(40);

/** The server makes table ids; a client's `id` (or `eventSeq`) is ignored. Status cannot be `in_play` by hand. */
export const createTableSchema = z.object({
  tournamentId: idSchema.optional(),
  label: labelSchema,
  status: z.enum(['free', 'out_of_service']).optional().default('free'),
});

export const updateTableSchema = z
  .object({
    label: labelSchema.optional(),
    status: z.enum(['free', 'out_of_service']).optional(),
  })
  .refine((v) => v.label !== undefined || v.status !== undefined);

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

/**
 * The admin moves a whole group to another table (TAB-007 item 3). `fromTableId` is the table the admin saw the group
 * on (null when it had none): a group that moved since is refused with 409 STALE_VERSION.
 */
export const groupMoveSchema = z.object({
  groupId: idSchema,
  fromTableId: idSchema.nullable(),
  toTableId: idSchema,
});

export type GroupMoveInput = z.infer<typeof groupMoveSchema>;

/** The admin confirms the pending refills and swaps (TAB-003 item 4): the `version` of the list they saw. */
export const confirmPendingSchema = z.object({
  version: z.string().regex(/^[0-9a-f]{64}$/),
});

export type ConfirmPendingInput = z.infer<typeof confirmPendingSchema>;
