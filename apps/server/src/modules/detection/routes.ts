import { Hono, type Context } from 'hono';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import type { TournamentEnv } from '../../lib/tournament-access.js';
import { validBody, validateRequest } from '../../lib/validator.js';
import { answerInTransaction, createIdempotencyMiddleware } from '../idempotency/service.js';
import { checkAll, checkPlayer, decide, runNow, setAutoCheck, setDetectionOn, setLicenceOverride, type DetectionActor } from './actions.js';
import { parseRegisterEnv, usesRealRegister } from './register-env.js';
import { SSTZ_REGISTER_URL } from './sstz-register.js';
import { decisionSchema, detectionPlayerParamSchema, detectionSwitchSchema, licenceOverrideSchema } from './validation.js';
import { detectionPlayers, queueView, type ViewContext } from './view.js';

/**
 * `/api/admin/t/:tournamentId/detections`: the section "Detekcie" (DET-006, DET-011), behind the console session and
 * `requireTournamentAccess` (the owner or a platform admin; another organiser `403`). Every write carries a request id
 * (PLT-001), and its audit entry and stored reply commit with it.
 *
 * - `GET /` the switch, the queue and every player of the tournament with what was found.
 * - `POST /check-all`, `POST /run`, `PUT /switch` `{ on }`: all players, the queue, the tournament's switch.
 * - `POST /:playerId/check`, `PUT /:playerId/licence` `{ override }`, `PUT /:playerId/auto-check` `{ on }`: one player.
 * - `PUT /:playerId/decision`: confirm (DET-008 item 1), reject (item 2) or take back (item 3, `{ decision: null }`).
 */
export function createDetectionRoutes(db: Db) {
  const idempotency = createIdempotencyMiddleware(db);
  const onePlayer = validateRequest({ param: detectionPlayerParamSchema });
  const settings = parseRegisterEnv();
  const realRegister = usesRealRegister({ ...settings, NODE_ENV: process.env.NODE_ENV ?? 'development' });

  const actorOf = (c: Context<TournamentEnv>): DetectionActor => ({ tournamentId: c.get('tournament').id, who: c.get('user').email });
  const contextOf = (c: Context<TournamentEnv>): ViewContext => ({ id: c.get('tournament').id, date: c.get('tournament').date, realRegister });
  const playerId = (c: Context) => (c.req.param('playerId') ?? '').toLowerCase();

  /** Changes one player and answers with them as they are after the change. */
  async function changePlayer(c: Context<TournamentEnv>, change: (tx: Db) => Promise<void>) {
    const out = await answerInTransaction(
      c,
      db,
      200,
      async (tx) => {
        await change(tx);
        const [player] = await detectionPlayers(tx, contextOf(c), playerId(c));
        if (!player) throw new AppError(404, ERROR_CODES.NOT_FOUND);
        return player;
      },
      (player) => ({ player }),
    );
    return c.json(out.body, out.status);
  }

  return new Hono<TournamentEnv>()
    .use('*', async (c, next) => {
      await next();
      c.header('Cache-Control', 'no-store');
    })
    .get('/', async (c) => {
      const tournament = c.get('tournament');
      return c.json(
        {
          detectionOn: tournament.detectionOn,
          available: true, // every server has a register: the SSTZ's or the fake one
          registerUrl: SSTZ_REGISTER_URL,
          queue: await queueView(db, tournament.id),
          players: await detectionPlayers(db, contextOf(c)),
        },
        200,
      );
    })
    .post('/check-all', idempotency, async (c) => {
      const out = await answerInTransaction(c, db, 200, (tx) => checkAll(tx, actorOf(c), settings.SSTZ_CACHE_DAYS), (result) => result);
      return c.json(out.body, out.status);
    })
    .post('/run', idempotency, async (c) => {
      const out = await answerInTransaction(
        c,
        db,
        200,
        async (tx) => {
          await runNow(tx, actorOf(c));
          return queueView(tx, c.get('tournament').id);
        },
        (queue) => ({ queue }),
      );
      return c.json(out.body, out.status);
    })
    .put('/switch', idempotency, validateRequest({ body: detectionSwitchSchema }), async (c) => {
      const { on } = validBody(c, detectionSwitchSchema);
      const out = await answerInTransaction(c, db, 200, (tx) => setDetectionOn(tx, actorOf(c), on), (result) => result);
      return c.json(out.body, out.status);
    })
    .post('/:playerId/check', onePlayer, idempotency, async (c) => changePlayer(c, (tx) => checkPlayer(tx, actorOf(c), playerId(c))))
    .put('/:playerId/licence', onePlayer, idempotency, validateRequest({ body: licenceOverrideSchema }), async (c) => {
      const { override } = validBody(c, licenceOverrideSchema);
      return changePlayer(c, (tx) => setLicenceOverride(tx, actorOf(c), playerId(c), override));
    })
    .put('/:playerId/auto-check', onePlayer, idempotency, validateRequest({ body: detectionSwitchSchema }), async (c) => {
      const { on } = validBody(c, detectionSwitchSchema);
      return changePlayer(c, (tx) => setAutoCheck(tx, actorOf(c), playerId(c), on));
    })
    .put('/:playerId/decision', onePlayer, idempotency, validateRequest({ body: decisionSchema }), async (c) => {
      const input = validBody(c, decisionSchema);
      return changePlayer(c, (tx) => decide(tx, actorOf(c), playerId(c), input));
    });
}
