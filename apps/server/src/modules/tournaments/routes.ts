import { Hono, type Context } from 'hono';
import type { Db } from '../../lib/db.js';
import { requirePlatformAdmin, type ConsoleEnv } from '../../lib/admin-middleware.js';
import { requireApprovedAccount, requireTournamentAccess, type TournamentEnv } from '../../lib/tournament-access.js';
import { AppError, errorResponse } from '../../lib/errors.js';
import { validateRequest, validBody } from '../../lib/validator.js';
import { answerInTransaction, createIdempotencyMiddleware } from '../idempotency/service.js';
import { archiveTournament, createTournament, deleteTournament, listConsoleTournaments, unarchiveTournament } from './service.js';
import { createTournamentSchema } from './validation.js';
import type { BlobStore } from '../../lib/blob-store.js';
import { deleteDiplomaFiles } from '../exports/diploma-templates/template-service.js';
import { deleteSponsorFiles } from '../sponsors/service.js';

/** Turns a service refusal into its error answer (code only, never prose). */
async function run<T>(c: Context, action: () => Promise<T>, status: 200 | 201 = 200) {
  try {
    return c.json(await action(), status);
  } catch (err) {
    if (err instanceof AppError) return errorResponse(c, err.status, err.code, err.field);
    throw err;
  }
}

/**
 * `/api/admin/tournaments` (ADM-011 items 1, 2 and 4; ADM-012): the console's list, create, archive,
 * unarchive and delete. The console session middleware that mounts this router checks the sign-in;
 * every route about one tournament goes through `requireTournamentAccess` (an unknown id answers `404`,
 * another organiser's tournament `403`), and creating needs an approved account (`403`).
 * Every write carries a request id (PLT-001) and writes its audit entry in the same transaction.
 */
export function createTournamentsConsoleRoutes(db: Db, options: { blobStore?: BlobStore | null } = {}) {
  const idempotency = createIdempotencyMiddleware(db);
  const access = requireTournamentAccess(db);

  return new Hono<ConsoleEnv>()
    .use('*', async (c, next) => {
      await next();
      c.header('Cache-Control', 'no-store');
    })
    .get('/', async (c) => c.json({ tournaments: await listConsoleTournaments(db, c.get('user')) }, 200))
    .post('/', requireApprovedAccount(), idempotency, validateRequest({ body: createTournamentSchema }), async (c) => {
      const input = validBody(c, createTournamentSchema);
      // PLT-001 item 2 (#758): the tournament, its default divisions and the stored reply commit together.
      try {
        const out = await answerInTransaction(c, db, 201, (tx) => createTournament(tx, c.get('user'), input), (view) => view);
        return c.json(out.body, out.status);
      } catch (err) {
        if (err instanceof AppError) return errorResponse(c, err.status, err.code, err.field);
        throw err;
      }
    })
    .post('/:tournamentId/archive', access, idempotency, async (c: Context<TournamentEnv>) =>
      run(c, () => archiveTournament(db, c.get('tournament').id, c.get('user').email)))
    // ADM-012 item 6: the access check first (another organiser's tournament is a 403), then only a platform admin.
    .post('/:tournamentId/unarchive', access, requirePlatformAdmin(403), idempotency, async (c: Context<TournamentEnv>) =>
      run(c, () => unarchiveTournament(db, c.get('tournament').id, c.get('user').email)))
    // ADM-012, ADM-017 item 3, SPN-003 item 5: the rows cascade with the tournament; its files are removed once it is gone.
    .delete('/:tournamentId', access, idempotency, async (c: Context<TournamentEnv>) =>
      run(c, async () => {
        const id = c.get('tournament').id;
        const out = await deleteTournament(db, id, c.get('user').email);
        await deleteDiplomaFiles(options.blobStore ?? null, id);
        await deleteSponsorFiles(options.blobStore ?? null, id);
        return out;
      }));
}
