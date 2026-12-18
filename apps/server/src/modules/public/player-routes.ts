import type { Context } from 'hono';
import { z } from 'zod';
import { createPublicRouter, publicRoute } from './respond.js';
import { publicPlayerPageSchema } from './schemas.js';
import { getPublicPlayerPage } from './player-page.js';
import type { Db } from '../../lib/db.js';
import type { Logger } from '../../lib/logger.js';
import { routeTournamentId, scopePublicToTournament } from '../../lib/tournament-scope.js';

/** Longest token the page accepts; a real one is 32 hex characters (REG-003 AC2). Longer is the same 404. */
export const MAX_PERSONAL_TOKEN_LENGTH = 128;

const tokenSchema = z.string().min(1).max(MAX_PERSONAL_TOKEN_LENGTH);

/**
 * The one `token` of the request, or null. Missing, repeated, empty, too long or malformed all give null, so
 * every one of them gets the same `404 NOT_FOUND` as an unknown token (REG-003 AC4). The value is never logged or echoed.
 */
function tokenOf(c: Context): string | null {
  const values = c.req.queries('token');
  if (values === undefined || values.length !== 1) return null;
  const parsed = tokenSchema.safeParse(values[0]);
  return parsed.success ? parsed.data : null;
}

/**
 * `GET /api/player?token=` (REG-003 items 3-4, DSH-006): the player's own page. Public (no login), no-store,
 * public fields only. GET only; any other method reaches the API's catch-all, the same 404 as elsewhere.
 * A failure inside the read answers 500 with a fixed log line (the token and its hash are never logged).
 */
export function createPlayerPageRoutes(db: Db, logger?: Logger) {
  // REG-003 item 5 (#1027): mounted at `/api/public/t/:tournamentId/player`, an unknown tournament is 404 and a
  // token finds only its own tournament's player. The old `/api/player` mount (no id) finds any token, as before.
  return createPublicRouter().use('*', scopePublicToTournament(db)).get(
    '/',
    publicRoute(
      publicPlayerPageSchema,
      (c) => {
        const token = tokenOf(c);
        return token === null ? Promise.resolve(null) : getPublicPlayerPage(db, token, routeTournamentId(c));
      },
      logger,
    ),
  );
}
