import { z } from 'zod';

/**
 * BUF-002 item 1: the buffet sign-in. The PIN is checked against the hash (any text is accepted here, so a wrong PIN
 * is counted as a wrong try, `401`); the name is trimmed and 1 to 60 characters, else `400`.
 */
export const buffetSigninSchema = z.object({
  pin: z.string().min(1).max(64),
  name: z.string().trim().min(1).max(60),
});
