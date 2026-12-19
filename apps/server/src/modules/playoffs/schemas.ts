import { z } from 'zod';
import { MAX_SEED } from '@tournaments/rules';
import { matchVersionSchema } from '../scoring/service.js';

/** `PUT /api/admin/playoffs/:divisionId/qualifiers-rule` (BRK-002 AC1, PLT-001): how many advance. */
export const qualifiersRuleSchema = z
  .object({
    mode: z.enum(['per_group', 'total']),
    count: z.number().int().min(1).max(1000),
  })
  .strict();
export type QualifiersRuleInput = z.infer<typeof qualifiersRuleSchema>;

export const divisionParamSchema = z.object({ divisionId: z.string().min(1).max(100) });

/** `POST /api/admin/playoffs/:divisionId/tie-decider` (BRK-003 AC1, PLT-001): the admin's decider for the last spot. */
export const tieDeciderSchema = z.object({ decider: z.enum(['play_in', 'mini_round_robin', 'draw']) }).strict();
export type TieDeciderInput = z.infer<typeof tieDeciderSchema>;

/**
 * What `divisions.tie_draw` holds: the recorded random draws of the division's ties. One entry per tie.
 * `key` names the tie the draw belongs to (see `tieKey` in `drawStore.ts`): a draw is used only for a tie with
 * exactly that key. Ids only, no names. The column is read entry by entry (`readStoredDraws`): an entry of
 * another shape or kind is ignored but kept.
 * - `seed_order` (RUL-010 Default): a seed and the drawn order of the level players, `chosen` is the whole order.
 * - `tie_decider` (BRK-003, RUL-010 item 1): the admin's decider for the last spot. `decider` is its kind; a
 *   `draw` keeps its `seed` and the `chosen` players who take the spots; a `play_in` or `mini_round_robin`
 *   keeps the `matchIds` it created and has no seed.
 */
export const storedDrawSchema = z
  .object({
    kind: z.enum(['seed_order', 'tie_decider']),
    key: z.string().min(1).max(5000),
    position: z.number().int().min(1),
    players: z.array(z.object({ playerId: z.string().min(1), groupId: z.string().min(1) })).min(2),
    seed: z.number().int().min(0).max(MAX_SEED).optional(),
    chosen: z.array(z.string().min(1)).max(1000),
    /** Open places of a `tie_decider` draw (a draw for the last spot); a `seed_order` draw has none. */
    spots: z.number().int().min(0).optional(),
    decider: z.enum(['play_in', 'mini_round_robin', 'draw']).optional(),
    matchIds: z.array(z.string().min(1)).max(100).optional(),
  })
  .strict()
  .superRefine((draw, ctx) => {
    if (draw.kind === 'seed_order' && (draw.seed === undefined || draw.chosen.length === 0)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'seed_order needs a seed and a chosen order' });
    }
    if (draw.kind === 'tie_decider' && (draw.decider === undefined || (draw.decider === 'draw' && draw.seed === undefined))) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'tie_decider needs a decider, and a draw needs a seed' });
    }
  });
export type StoredDraw = z.infer<typeof storedDrawSchema>;

/**
 * `POST /api/admin/playoffs/:divisionId/bracket` (BRK-004 item 3, PLT-001): the chosen mode and the preview's
 * `version`, the optimistic lock: a confirmation made on a preview whose qualifiers or seeds changed is refused.
 */
export const confirmBracketSchema = z
  .object({
    mode: z.enum(['byes', 'play_in']),
    version: z.string().regex(/^[0-9a-f]{32}$/),
  })
  .strict();
export type ConfirmBracketInput = z.infer<typeof confirmBracketSchema>;

/**
 * `POST /api/admin/playoffs/:divisionId/bracket-swap` (BRK-004 item 5, #893, PLT-001): the two seed positions (1-based)
 * whose players change places in a straight division's drawn bracket, and the preview's `version`, the optimistic lock.
 */
export const bracketSwapSchema = z
  .object({
    seedA: z.number().int().min(1).max(64),
    seedB: z.number().int().min(1).max(64),
    version: z.string().regex(/^[0-9a-f]{32}$/),
  })
  .strict()
  .refine((v) => v.seedA !== v.seedB, { path: ['seedB'] });
export type BracketSwapInput = z.infer<typeof bracketSwapSchema>;

/**
 * `POST /api/admin/playoffs/:divisionId/complete` (BRK-006 item 1, DIV-004, PLT-001): the placings' `version` from
 * `GET .../placings`, the optimistic lock: a completion made on placings that have changed since is refused.
 */
export const completeDivisionSchema = z.object({ version: z.string().regex(/^[0-9a-f]{32}$/) }).strict();
export type CompleteDivisionInput = z.infer<typeof completeDivisionSchema>;

/** `/:divisionId/unplayed-matches/:matchId/…` (BRK-001 item 2): the division and one of its group matches. */
export const unplayedMatchParamSchema = z.object({
  divisionId: z.string().min(1).max(100),
  matchId: z.string().min(1).max(100),
});

/**
 * `POST /api/admin/playoffs/:divisionId/unplayed-matches/:matchId/walkover` (BRK-001 item 2, PLT-001): the admin records an
 * unplayed group match as a walkover for side A or B. `version` is the match's version the admin saw (optimistic lock); the
 * request id travels in the `x-request-id` header.
 */
export const forceWalkoverSchema = z
  .object({
    version: matchVersionSchema,
    winner: z.enum(['A', 'B']),
  })
  .strict();
export type ForceWalkoverInput = z.infer<typeof forceWalkoverSchema>;

/** `POST /api/admin/playoffs/:divisionId/unplayed-matches/:matchId/cancel` (BRK-001 item 2, PLT-001): the admin cancels it. */
export const forceCancelSchema = z.object({ version: matchVersionSchema }).strict();
export type ForceCancelInput = z.infer<typeof forceCancelSchema>;
