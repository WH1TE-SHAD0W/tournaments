import { getPublicTournament } from './service.js';
import { createPublicRouter, publicRoute } from './respond.js';
import { publicTournamentSchema } from './schemas.js';
import { validateRequest } from '../../lib/validator.js';
import { getTableSnapshot } from '../live/snapshot.js';
import { publicTableSnapshotSchema, tableIdParamSchema } from '../live/snapshot-schema.js';
import type { Db } from '../../lib/db.js';
import type { Logger } from '../../lib/logger.js';

/** Public read endpoints (PLT-002): no login, public fields only (PRV-001), never cached. Mounted at `/api/public`. */
export function createPublicRoutes(db: Db, logger?: Logger) {
  return createPublicRouter()
    .get('/tournament', publicRoute(publicTournamentSchema, () => getPublicTournament(db), logger))
    .get('/tables/:id', validateRequest({ param: tableIdParamSchema }), publicRoute(publicTableSnapshotSchema, (c) => getTableSnapshot(db, c.req.param('id') ?? ''), logger));
}
