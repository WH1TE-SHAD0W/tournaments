import { z } from 'zod';

/** Longest search text and largest page the public matches list accepts (250 viewers read it). */
export const MAX_SEARCH_LENGTH = 50;
export const MAX_PAGE_SIZE = 100;
export const DEFAULT_PAGE_SIZE = 50;

/** No control characters (a NUL byte would make Postgres fail with a 500). */
const NO_CONTROL = /^[^\u0000-\u001f\u007f]*$/;

const divisionIdSchema = z.string().min(1).max(100).regex(NO_CONTROL);

/** `GET /api/public/matches` (DSH-003): unknown filter values are a 400. */
export const matchesQuerySchema = z.object({
  filter: z.enum(['playing', 'upcoming', 'finished']).optional(),
  divisionId: divisionIdSchema.optional(),
  q: z.string().trim().max(MAX_SEARCH_LENGTH).regex(NO_CONTROL).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
});

/** `GET /api/public/standings` (DSH-004): optionally one division. */
export const standingsQuerySchema = z.object({
  divisionId: divisionIdSchema.optional(),
});

export type MatchesQuery = z.infer<typeof matchesQuerySchema>;
export type StandingsQuery = z.infer<typeof standingsQuerySchema>;
