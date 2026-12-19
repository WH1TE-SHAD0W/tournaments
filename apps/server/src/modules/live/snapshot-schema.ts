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

/**
 * DSH-007 item 2 (#1102): the stage line of a match, codes and ids only (the screen writes the Slovak text): a group
 * match its group's id and name, a playoff match its round as a code with its number (the bracket's round, 0 the
 * play-in), a tie decider only its kind. Null when the match has none of these. Public: not personal.
 */
export const publicMatchStageSchema = z
  .discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('group'), groupId: z.string(), groupName: z.string() }),
    z.strictObject({
      kind: z.literal('playoff'),
      round: z.enum(['playIn', 'round', 'eighth', 'quarter', 'semi', 'final', 'thirdPlace']),
      number: z.number().int(),
    }),
    z.strictObject({ kind: z.literal('decider') }),
  ])
  .nullable();

export type PublicMatchStage = z.infer<typeof publicMatchStageSchema>;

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
  /**
   * SCO-009 item 8, DSH-002 item 3, DSH-007 item 2 (#1086): the player whose timeout runs now ('A' or 'B'), null when
   * none runs (also once `timeoutEndsAt` has passed). The screens show the timeout view while it is set. Public: not
   * personal. Optional for an older server.
   */
  timeoutPlayer: z.enum(['A', 'B']).nullable().optional(),
  /** The referee's typed name saved on the match (start or the latest referee takeover); null when none was typed. */
  refereeName: z.string().nullable(),
  /**
   * SCO-015 AC6: the player on the referee's left when the match started; null for a match started before sides were
   * saved (AC7: player A stays first in every set, as when the field is left out). With `setIndex`, a screen puts the players on the sides of the set in play (`playerOnLeft`). Public: not personal.
   */
  startLeft: z.enum(['A', 'B']).nullable().optional(),
  /** SCO-009 item 6: which player has used their one timeout of the match. Public: not personal. */
  timeoutUsed: z.strictObject({ A: z.boolean(), B: z.boolean() }).optional(),
  /** SCO-016 item 7: the cards given, by side. Public: not personal. */
  cards: z
    .strictObject({
      A: z.strictObject({ yellow: z.boolean(), red: z.boolean() }),
      B: z.strictObject({ yellow: z.boolean(), red: z.boolean() }),
    })
    .optional(),
  /**
   * The finished sets in order with their stamps (DSH-007 item 2, SCO-014 item 1): `startedAt` is null when the
   * set's row has no start stamp; `endedAt` is always set. ISO 8601 with an offset, like `timeoutEndsAt`.
   */
  games: z.array(
    z.strictObject({
      index: z.number().int(),
      pointsA: z.number().int(),
      pointsB: z.number().int(),
      startedAt: z.string().nullable(),
      endedAt: z.string(),
    }),
  ),
  /** When the set in play started (its game row's stamp, SCO-014); null when the row has no stamp. */
  setStartedAt: z.string().nullable(),
  /** When the match started: the first set's stamp (SCO-014); null when it has no stamp. */
  matchStartedAt: z.string().nullable(),
  /** DSH-007 item 2: the group or the playoff round of the match (#1102). Optional for an older server. */
  stage: publicMatchStageSchema.optional(),
});

export const publicTableQueueItemSchema = z.strictObject({
  matchId: z.string(),
  position: z.number().int(),
  called: z.boolean(),
  playerA: playerNameSchema,
  playerB: playerNameSchema,
  /** DSH-007 item 2: the group or the playoff round of the queued game (#1102). Optional for an older server. */
  stage: publicMatchStageSchema.optional(),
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
