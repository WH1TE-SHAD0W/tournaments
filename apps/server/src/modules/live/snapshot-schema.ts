import { z } from 'zod';

/**
 * Public shape of one table's current state (LIV-005 AC1, PRV-001 AC2). Names, scores, the table
 * label, statuses and the called flag only; never the lock, a device, sex, age or contact details.
 * The one referee field is the name typed on the match in play (`current.refereeName`, SCO-003
 * item 3, DSH-007 item 2; owner decision, 18 Dec 2026, #971): there is no match in play, and so no
 * name, before the start, and queue items never carry it. The score fields match the `score` live
 * event so a screen can use either.
 */
export const tableIdParamSchema = z.object({
  id: z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/),
});

const playerNameSchema = z.string().nullable();

export const publicTableMatchSchema = z.strictObject({
  matchId: z.string(),
  status: z.literal('in_play'),
  playerA: playerNameSchema,
  playerB: playerNameSchema,
  bestOf: z.number().int(),
  sets: z.array(z.number().int()).length(2),
  points: z.array(z.number().int()).length(2),
  setIndex: z.number().int(),
  server: z.enum(['A', 'B']),
  timeoutEndsAt: z.string().nullable(),
  /** The referee's typed name saved on the match (start or the latest referee takeover); null when none was typed. */
  refereeName: z.string().nullable(),
});

export const publicTableQueueItemSchema = z.strictObject({
  matchId: z.string(),
  position: z.number().int(),
  called: z.boolean(),
  playerA: playerNameSchema,
  playerB: playerNameSchema,
});

export const publicTableSnapshotSchema = z.strictObject({
  id: z.string(),
  label: z.string(),
  status: z.enum(['free', 'in_play', 'out_of_service']),
  /** The table's event sequence number the data below reflects (never newer than the data). */
  seq: z.number().int(),
  current: publicTableMatchSchema.nullable(),
  queue: z.array(publicTableQueueItemSchema),
});

export type PublicTableSnapshot = z.infer<typeof publicTableSnapshotSchema>;
