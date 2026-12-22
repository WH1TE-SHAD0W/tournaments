import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { sponsorLogoKey, type BlobStore } from '../../lib/blob-store.js';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES, errorResponse } from '../../lib/errors.js';
import type { TournamentEnv } from '../../lib/tournament-access.js';
import { validBody, validateRequest } from '../../lib/validator.js';
import { answerInTransaction, createIdempotencyMiddleware } from '../idempotency/service.js';
import { LOGO_FIELD, LOGO_MAX_BYTES, prepareSponsorLogo } from './logo-file.js';
import {
  consoleSponsor,
  createSponsor,
  deleteSponsor,
  listSponsors,
  removeUnusedLogo,
  reorderSponsors,
  setLogo,
  storeLogo,
  updateSponsor,
  type SponsorActor,
} from './service.js';
import { sponsorBodySchema, sponsorOrderSchema, sponsorParamSchema } from './validation.js';

/** The file and the multipart overhead; a larger body is refused before it is read. */
const MAX_UPLOAD_BYTES = LOGO_MAX_BYTES + 64 * 1024;

const logoInvalid = () => new AppError(400, ERROR_CODES.SPONSOR_LOGO_INVALID, LOGO_FIELD);

async function readLogo(c: Context): Promise<Uint8Array> {
  let file: unknown;
  try {
    file = (await c.req.parseBody())[LOGO_FIELD];
  } catch {
    throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, LOGO_FIELD);
  }
  if (!(file instanceof File)) throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, LOGO_FIELD);
  if (file.size > LOGO_MAX_BYTES) throw logoInvalid();
  return new Uint8Array(await file.arrayBuffer());
}

/**
 * SPN-002, SPN-003: `/api/admin/t/:tournamentId/sponsors`, behind the console session and `requireTournamentAccess`
 * (the owner or a platform admin; another organiser `403`). Every write carries a request id (PLT-001), and its audit
 * entry and stored reply commit with it. No answer holds a storage key.
 *
 * - `GET /` the sponsors in the organiser's order.
 * - `POST /`, `PUT /:sponsorId`, `DELETE /:sponsorId`: adds, replaces the fields of, deletes one.
 * - `PUT /order` `{ ids }`: all the sponsors in their new order.
 * - `PUT /:sponsorId/logo` multipart `logo`, `DELETE /:sponsorId/logo`.
 */
export function createSponsorsRoutes(db: Db, deps: { store: BlobStore | null }) {
  const idempotency = createIdempotencyMiddleware(db);
  const oneSponsor = validateRequest({ param: sponsorParamSchema });
  const sponsorId = (c: Context) => (c.req.param('sponsorId') ?? '').toLowerCase();
  const actorOf = (c: Context<TournamentEnv>): SponsorActor => ({ tournamentId: c.get('tournament').id, who: c.get('user').email });

  return new Hono<TournamentEnv>()
    .use('*', async (c, next) => {
      await next();
      c.header('Cache-Control', 'no-store');
    })
    .get('/', async (c) => c.json({ sponsors: (await listSponsors(db, c.get('tournament').id)).map(consoleSponsor) }, 200))
    .post('/', idempotency, validateRequest({ body: sponsorBodySchema }), async (c) => {
      const input = validBody(c, sponsorBodySchema);
      const out = await answerInTransaction(c, db, 201, (tx) => createSponsor(tx, actorOf(c), input), consoleSponsor);
      return c.json(out.body, out.status);
    })
    // Before `/:sponsorId`, which would refuse "order" as an id.
    .put('/order', idempotency, validateRequest({ body: sponsorOrderSchema }), async (c) => {
      const { ids } = validBody(c, sponsorOrderSchema);
      const out = await answerInTransaction(c, db, 200, (tx) => reorderSponsors(tx, actorOf(c), ids), (rows) => ({ sponsors: rows.map(consoleSponsor) }));
      return c.json(out.body, out.status);
    })
    .put('/:sponsorId', oneSponsor, idempotency, validateRequest({ body: sponsorBodySchema }), async (c) => {
      const input = validBody(c, sponsorBodySchema);
      const out = await answerInTransaction(c, db, 200, (tx) => updateSponsor(tx, actorOf(c), sponsorId(c), input), consoleSponsor);
      return c.json(out.body, out.status);
    })
    .delete('/:sponsorId', oneSponsor, idempotency, async (c) => {
      let oldKey: string | null = null;
      const out = await answerInTransaction(
        c,
        db,
        200,
        async (tx) => {
          oldKey = (await deleteSponsor(tx, actorOf(c), sponsorId(c))).logoKey;
        },
        () => ({ deleted: true as const }),
      );
      await removeUnusedLogo(db, deps.store, c.get('tournament').id, sponsorId(c), oldKey);
      return c.json(out.body, out.status);
    })
    .put(
      '/:sponsorId/logo',
      oneSponsor,
      bodyLimit({ maxSize: MAX_UPLOAD_BYTES, onError: (c) => errorResponse(c, 400, ERROR_CODES.SPONSOR_LOGO_INVALID, LOGO_FIELD) }),
      idempotency,
      async (c) => {
        const id = sponsorId(c);
        const logo = await prepareSponsorLogo(await readLogo(c));
        const tournamentId = c.get('tournament').id;
        const key = sponsorLogoKey(tournamentId, id, logo.sha256);
        let oldKey: string | null = null;
        try {
          const out = await answerInTransaction(
            c,
            db,
            200,
            async (tx) => {
              await storeLogo(tx, deps.store, tournamentId, id, key, logo);
              const result = await setLogo(tx, actorOf(c), id, { key, contentType: logo.contentType });
              oldKey = result.oldKey;
              return result.sponsor;
            },
            consoleSponsor,
          );
          await removeUnusedLogo(db, deps.store, tournamentId, id, oldKey);
          return c.json(out.body, out.status);
        } catch (err) {
          // Not saved (the sponsor was deleted meanwhile, or the database failed): the new object is not needed.
          await removeUnusedLogo(db, deps.store, tournamentId, id, key);
          throw err;
        }
      },
    )
    .delete('/:sponsorId/logo', oneSponsor, idempotency, async (c) => {
      let oldKey: string | null = null;
      const out = await answerInTransaction(
        c,
        db,
        200,
        async (tx) => {
          const result = await setLogo(tx, actorOf(c), sponsorId(c), null);
          oldKey = result.oldKey;
          return result.sponsor;
        },
        consoleSponsor,
      );
      await removeUnusedLogo(db, deps.store, c.get('tournament').id, sponsorId(c), oldKey);
      return c.json(out.body, out.status);
    });
}
