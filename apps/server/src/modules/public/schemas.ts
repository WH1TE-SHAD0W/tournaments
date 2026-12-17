import { z } from 'zod';

/**
 * The single list of public response shapes (PLT-002 AC2, PRV-001 AC2). Every object is
 * `strictObject` and every response is built field by field from these schemas, never by
 * spreading a database row, so a column added later cannot leak. New public endpoints add
 * their schema here and are covered by `expectPublicResponse` in `__tests__/public-fields.ts`.
 */
export const divisionStageSchema = z.enum(['pool', 'started', 'group_stage', 'playoffs', 'completed']);

export const publicDivisionSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  stage: divisionStageSchema,
});

export const publicTournamentSchema = z.strictObject({
  name: z.string(),
  date: z.string(),
  venue: z.string(),
  divisions: z.array(publicDivisionSchema),
});

export type PublicTournament = z.infer<typeof publicTournamentSchema>;
