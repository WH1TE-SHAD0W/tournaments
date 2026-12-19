import { z } from 'zod';

/**
 * BUF-002 item 1: the buffet sign-in. The PIN is checked against the hash (any text is accepted here, so a wrong PIN
 * is counted as a wrong try, `401`); the name is trimmed and 1 to 60 characters, else `400`.
 */
export const buffetSigninSchema = z.object({
  pin: z.string().min(1).max(64),
  name: z.string().trim().min(1).max(60),
});

/** BUF-007: the player id in the two buffet routes (and undo); anything that is not a uuid is `400`. */
export const buffetPlayerParamSchema = z.object({ playerId: z.string().uuid() });

/** BUF-004 item 3: the table's search; trimmed, at most 60 characters (a name's length). */
export const buffetPlayersQuerySchema = z.object({ q: z.string().trim().max(60).optional() });
