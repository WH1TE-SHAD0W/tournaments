import { z } from 'zod';

export const detectionPlayerParamSchema = z.object({ playerId: z.string().uuid() });
/** The two switches: of the tournament (DET-011 item 5) and of one player (item 4). */
export const detectionSwitchSchema = z.strictObject({ on: z.boolean() });
/** DET-011 item 2: true "Aktívna", false "Neaktívna", null "Podľa registra". */
export const licenceOverrideSchema = z.strictObject({ override: z.boolean().nullable() });
/**
 * DET-008 and DET-011 item 3: confirm a person (their registration number, or one typed by hand, or none), reject, or take
 * the decision back (null). `confirmClub` says that the organiser accepted that a "Klub" player becomes "SSTZ".
 */
export const decisionSchema = z.union([
  z.strictObject({
    decision: z.literal('confirmed'),
    number: z.string().regex(/^\d{1,10}$/).optional(),
    typed: z.boolean().optional(),
    confirmClub: z.boolean().optional(),
    /** What the button said: whether this confirmation is for an active licence, so sets "SSTZ" (DET-008 item 1). */
    sstz: z.boolean(),
  }),
  z.strictObject({ decision: z.literal('rejected') }),
  z.strictObject({ decision: z.null() }),
]);
export type DecisionInput = z.infer<typeof decisionSchema>;
