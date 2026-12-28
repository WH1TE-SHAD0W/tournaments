import { and, eq, isNotNull, ne, or, sql } from 'drizzle-orm';
import type { Db } from '../../lib/db.js';
import type { DbTransaction } from '../../lib/events.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { currentTournamentId } from '../../lib/current-tournament.js';
import { auditService, removeEventDataFromAuditEntries } from '../audit/service.js';
import { clearRepliesMentioningAny, createIdempotencyService, routeKey, type IdempotencyService } from '../idempotency/service.js';
import { divisions } from '../divisions/schema.js';
import { tournaments } from '../tournament/schema.js';
import { players } from './schema.js';
import { lockRegistrations } from './service.js';
import { lockEveryDivision } from './merge.js';
import { removeTournamentDetections } from '../detection/service.js';

/**
 * Why the removal is not offered yet (codes, never prose): the tournament is not Completed (or Archived,
 * which only follows Completed), or one of its divisions is not `completed`.
 */
export type EventDataBlock = 'tournament_not_completed' | 'divisions_not_completed';

/** PRV-003 item 1: whether the action is offered, and how many players still hold age, sex, phone or email. */
export interface EventDataStatus {
  available: boolean;
  reason: EventDataBlock | null;
  playersWithData: number;
}

/** The answer of the removal: counts only, no names or personal data. */
export interface EventDataRemoval {
  players: number;
  auditEntries: number;
  storedReplies: number;
}

const FINISHED_TOURNAMENT = ['Completed', 'Archived'];

const holdsEventData = or(isNotNull(players.age), isNotNull(players.sex), isNotNull(players.phone), isNotNull(players.email));

async function statusOf(db: Db, tournamentId: string): Promise<EventDataStatus> {
  const [tournament] = await db.select({ status: tournaments.status }).from(tournaments).where(eq(tournaments.id, tournamentId)).limit(1);
  if (!tournament) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  const [{ open }] = await db
    .select({ open: sql<number>`count(*)::int` })
    .from(divisions)
    .where(and(eq(divisions.tournamentId, tournamentId), ne(divisions.stage, 'completed')));
  const [{ held }] = await db
    .select({ held: sql<number>`count(*)::int` })
    .from(players)
    .where(and(eq(players.tournamentId, tournamentId), holdsEventData));
  const reason: EventDataBlock | null = !FINISHED_TOURNAMENT.includes(tournament.status)
    ? 'tournament_not_completed'
    : open > 0
      ? 'divisions_not_completed'
      : null;
  return { available: reason === null, reason, playersWithData: held };
}

/** PRV-003 item 1: what the admin screen shows before offering the action. */
export async function getEventDataStatus(db: Db, tournamentId?: string): Promise<EventDataStatus> {
  return statusOf(db, tournamentId ?? (await currentTournamentId(db as unknown as DbTransaction)));
}

/**
 * PRV-003 items 1 and 2 (#438): after the admin confirmed it, removes every player's age, sex, phone and
 * email in one tournament, in one transaction:
 * - each player record of the tournament gets null age, sex, phone and email; names, statuses, groups,
 *   matches, standings and placings stay (item 2);
 * - every detection in the SSTZ register goes, and the whole cache of its searches (DET-009 item 5);
 * - the audit entries that copied those values lose them (removeEventDataFromAuditEntries);
 * - the stored request replies that mention those players are cleared (clearRepliesMentioningAny);
 * - one audit entry `players.event_data_remove` with counts only is written.
 *
 * Refused with 409 INVALID_STATE (field `tournament` or `divisions`) unless the tournament is Completed or
 * Archived and every one of its divisions is `completed`; nothing changes then. Running it again removes
 * nothing more and answers zero players.
 *
 * LOCK ORDER, as in deletePlayerData: the registration lock, every division lock, then the rows.
 */
export async function removeEventData(
  db: Db,
  actorWho = 'admin@tournaments.sk',
  options: { requestId?: string; idempotency?: { service: IdempotencyService; route: string }; tournamentId?: string } = {},
): Promise<EventDataRemoval> {
  return await db.transaction(async (tx) => {
    const t = tx as unknown as DbTransaction;
    const txDb = tx as unknown as Db;
    await lockRegistrations(txDb);
    const run = async (): Promise<EventDataRemoval> => {
      const tournamentId = options.tournamentId ?? (await currentTournamentId(t));
      await lockEveryDivision(t, tournamentId);
      const status = await statusOf(txDb, tournamentId);
      if (status.reason === 'tournament_not_completed') throw new AppError(409, ERROR_CODES.INVALID_STATE, 'tournament');
      if (status.reason === 'divisions_not_completed') throw new AppError(409, ERROR_CODES.INVALID_STATE, 'divisions');

      const all = await t
        .select({ id: players.id, phone: players.phone, email: players.email })
        .from(players)
        .where(eq(players.tournamentId, tournamentId))
        .orderBy(players.id)
        .for('update');
      const updated = await t
        .update(players)
        .set({ age: null, sex: null, phone: null, email: null, updatedAt: new Date() })
        .where(and(eq(players.tournamentId, tournamentId), holdsEventData))
        .returning({ id: players.id });

      // DET-009 item 5, PRV-003 item 5: every detection of the tournament and the whole cache of register searches.
      await removeTournamentDetections(txDb, tournamentId);

      // Every player of the tournament, not only those changed now, so a repeated run also scrubs copies written since.
      const auditEntries = await removeEventDataFromAuditEntries(txDb, all.map((p) => ({ playerId: p.id, phone: p.phone, email: p.email })));
      const needles = all.flatMap((p) => [p.id, p.phone, p.email]).filter((v): v is string => typeof v === 'string');
      const { cleared: storedReplies } = await clearRepliesMentioningAny(txDb, needles);

      const result: EventDataRemoval = { players: updated.length, auditEntries, storedReplies };
      await auditService.record(txDb, { who: actorWho, what: 'players.event_data_remove', before: null, after: { ...result } });
      return result;
    };

    if (!options.requestId) return run();
    // As in deletePlayerData: the reply is stored in this transaction; routes pass the middleware's own service.
    const service = options.idempotency?.service ?? createIdempotencyService(db);
    const route = options.idempotency?.route ?? routeKey('POST', '/api/admin/players/event-data/remove');
    const out = await service.checkAndStore(options.requestId, route, async () => ({ status: 200, body: await run() }), txDb);
    return out.body as EventDataRemoval;
  });
}
