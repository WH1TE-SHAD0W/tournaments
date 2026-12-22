import { z } from 'zod';
import { matchVersionSchema } from '../scoring/service.js';
import { publicTableMatchSchema, publicTableQueueItemSchema, publicTableSnapshotSchema } from './snapshot-schema.js';

/** REG-008 item 6: `playerA`/`playerB` are the real names here, with the nickname (null when none) beside them. */
const nicknames = { nicknameA: z.string().nullable(), nicknameB: z.string().nullable() };

/**
 * The admin control room board (TAB-006 AC1): the public table shape plus each match's nicknames and `version`, the
 * optimistic lock a queue change (TAB-004, `POST /api/admin/tables/queue-changes`) sends back. Served by the admin board route
 * only; the public snapshot, the public table routes and the live payloads keep `publicTableSnapshotSchema`, which
 * has neither.
 */
// The referee's typed name is public on the TV (#971) but the board never needed it (TAB-006 item 1): it stays off,
// and so do the TV card's set stamps (`games`, `setStartedAt`, `matchStartedAt`, #993) and its stage line (#1102).
// The cards given and the used timeouts stay on: the board shows them on each player's side (TAB-006 item 1, #1239).
export const adminTableMatchSchema = publicTableMatchSchema
  .omit({ refereeName: true, games: true, setStartedAt: true, matchStartedAt: true, startLeft: true, stage: true, timeoutPlayer: true }).extend({ version: matchVersionSchema, ...nicknames });
export const adminTableQueueItemSchema = publicTableQueueItemSchema.omit({ stage: true }).extend({ version: matchVersionSchema, ...nicknames });

export const adminTableSnapshotSchema = publicTableSnapshotSchema.extend({
  current: adminTableMatchSchema.nullable(),
  queue: z.array(adminTableQueueItemSchema),
});

/**
 * A group on a table of the admin board (TAB-007 item 2), in the order the table plays them: its division, its
 * matches left, whether it has started (an admin move is refused then) and whether it is shared with another table.
 */
export const adminBoardGroupSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  divisionId: z.string(),
  divisionName: z.string(),
  matchesLeft: z.number().int().min(0),
  started: z.boolean(),
  tableId: z.string().nullable(),
  shared: z.boolean(),
});

export const adminBoardTableSchema = adminTableSnapshotSchema.extend({ groups: z.array(adminBoardGroupSchema) });

export const adminBoardSchema = z.strictObject({ tables: z.array(adminBoardTableSchema) });

export type AdminTableSnapshot = z.infer<typeof adminTableSnapshotSchema>;
export type AdminBoardGroup = z.infer<typeof adminBoardGroupSchema>;
export type AdminBoard = z.infer<typeof adminBoardSchema>;
