import { z } from 'zod';
import { updateTournamentSchema } from '../tournament/validation.js';

/**
 * ADM-011 item 2: a new tournament's name, date and venue, each required, with the same limits as the
 * setup form (ADM-002 item 1). Strict: nothing else, so a client can never set the owner, state or id.
 */
export const createTournamentSchema = updateTournamentSchema.pick({ name: true, date: true, venue: true }).required();
export type CreateTournamentInput = z.infer<typeof createTournamentSchema>;

/** A tournament id in a path: the generated form (ADM-002 item 4), but any short text is looked up and simply not found. */
export const tournamentIdParamSchema = z.object({ tournamentId: z.string().trim().min(1).max(64) });

/** DSH-009 item 3, PRV-001 item 4: a row of `/turnaje`, exactly these four fields. */
export const publicTournamentListItemSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  venue: z.string(),
  date: z.string(),
});

/** `GET /api/public/tournaments`: the list, nothing else (no count, owner, state or settings). */
export const publicTournamentListSchema = z.strictObject({
  tournaments: z.array(publicTournamentListItemSchema),
});

/** `GET /api/public/tournaments/:tournamentId`: one tournament's public header (DSH-010). */
export const publicTournamentItemSchema = z.strictObject({
  tournament: publicTournamentListItemSchema,
});
