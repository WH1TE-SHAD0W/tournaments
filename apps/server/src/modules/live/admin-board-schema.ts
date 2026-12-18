import { z } from 'zod';
import { matchVersionSchema } from '../scoring/service.js';
import { publicTableMatchSchema, publicTableQueueItemSchema, publicTableSnapshotSchema } from './snapshot-schema.js';

/**
 * The admin control room board (TAB-006 AC1): the public table shape plus each match's `version`, the optimistic
 * lock a queue change (TAB-004, `POST /api/admin/tables/queue-changes`) sends back. Served by the admin board route
 * only; the public snapshot, the public table routes and the live payloads keep `publicTableSnapshotSchema`, which
 * has no version.
 */
export const adminTableMatchSchema = publicTableMatchSchema.extend({ version: matchVersionSchema });
export const adminTableQueueItemSchema = publicTableQueueItemSchema.extend({ version: matchVersionSchema });

export const adminTableSnapshotSchema = publicTableSnapshotSchema.extend({
  current: adminTableMatchSchema.nullable(),
  queue: z.array(adminTableQueueItemSchema),
});

export const adminBoardSchema = z.strictObject({ tables: z.array(adminTableSnapshotSchema) });

export type AdminTableSnapshot = z.infer<typeof adminTableSnapshotSchema>;
export type AdminBoard = z.infer<typeof adminBoardSchema>;
