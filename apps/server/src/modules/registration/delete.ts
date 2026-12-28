import { and, eq, or } from 'drizzle-orm';
import type { Db } from '../../lib/db.js';
import type { DbTransaction } from '../../lib/events.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { anonymiseAuditEntries, auditService } from '../audit/service.js';
import { clearRepliesMentioning, createIdempotencyService, routeKey, type IdempotencyService } from '../idempotency/service.js';
import { groupMemberships } from '../divisions/group-schema.js';
import { matches } from '../scoring/schema.js';
import { emitQueueChanged, emitRefresh } from '../live/service.js';
import { DELETED_TOKEN_HASH, players } from './schema.js';
import { deleteRefreshments } from '../buffet/service.js';
import { removeDetection } from '../detection/service.js';
import { findPossibleDuplicates, lockRegistrations } from './service.js';
import { lockEveryDivision, recomputeDuplicateFlag } from './merge.js';
import { currentTournamentId } from '../../lib/current-tournament.js';

/**
 * PRV-004 item 1: the name a deleted player's results show from now on. One fixed value for every
 * deleted player, so it says nothing about who it was; the rows stay apart by their ids.
 */
export const ANONYMISED_PLAYER_NAME = 'Anonymný hráč';

/**
 * `removed`: the record had no group place, no match and no final placing, so the row itself was deleted.
 * `anonymised`: the record holds results, so it stays under its id (matches, standings and the bracket stay
 * consistent) with the placeholder name and no age, sex, phone, email or personal link.
 */
export type DeletePlayerMode = 'removed' | 'anonymised';

/** The answer: no name, no id of a removed record, no personal data (PRV-004 item 3). */
export interface DeletePlayerResult {
  mode: DeletePlayerMode;
  anonymisedAuditEntries: number;
}

const UNPLAYED = ['scheduled', 'called'];

/** The record's version as the admin screen holds it: `updatedAt` in ISO form, to the millisecond. */
export function playerVersion(updatedAt: Date): string {
  return updatedAt.toISOString();
}

/**
 * PRV-004 items 1 and 3: deletes everything about one player, after the admin confirmed it on a screen
 * that named the player and sent the record's `version` (its `updatedAt`) from that screen.
 *
 * - A record with no group place, no match and no final placing is deleted (with it, its personal-link hash).
 * - A record that holds results is anonymised in place: name → ANONYMISED_PLAYER_NAME, nickname → none, age, sex, phone and
 *   email → null, personal-link hash → DELETED_TOKEN_HASH, its encrypted copy → null, duplicate flag off. Its id stays, so its matches,
 *   group place, standings, bracket and exports stay consistent and show the placeholder.
 * - Every audit entry that holds the player's data is anonymised (anonymiseAuditEntries); stored request
 *   replies that mention the id, name, phone or email are cleared; other records' duplicate flags are
 *   recomputed; one audit entry `player.delete` with no personal data is written.
 *
 * Refusals: 404 NOT_FOUND for an unknown or already deleted player; 409 STALE_VERSION when the record changed
 * after the admin's screen read it. Nothing changes then.
 *
 * LOCK ORDER, as in mergePlayers: the registration lock, every division lock, then the player's row.
 */
export async function deletePlayerData(
  db: Db,
  playerId: string,
  version: string,
  actorWho = 'admin@tournaments.sk',
  options: { requestId?: string; idempotency?: { service: IdempotencyService; route: string }; tournamentId?: string } = {},
): Promise<DeletePlayerResult> {
  return await db.transaction(async (tx) => {
    const t = tx as unknown as DbTransaction;
    await lockRegistrations(tx as unknown as Db);
    const run = async (): Promise<DeletePlayerResult> => {
      const tournamentId = options.tournamentId ?? (await currentTournamentId(t));
      await lockEveryDivision(t, tournamentId);
      // ADM-011 item 4: a player of another tournament is not found.
      const [player] = await t.select().from(players).where(and(eq(players.id, playerId), eq(players.tournamentId, tournamentId))).for('update');
      if (!player || player.personalTokenHash === DELETED_TOKEN_HASH) throw new AppError(404, ERROR_CODES.NOT_FOUND);
      if (playerVersion(player.updatedAt) !== version) throw new AppError(409, ERROR_CODES.STALE_VERSION, 'version');

      const own = await t
        .select({ id: matches.id, tableId: matches.tableId, status: matches.status, stage: matches.stage })
        .from(matches)
        .where(or(eq(matches.playerAId, playerId), eq(matches.playerBId, playerId), eq(matches.winnerId, playerId)));
      const [place] = await t.select({ id: groupMemberships.id }).from(groupMemberships).where(eq(groupMemberships.playerId, playerId)).limit(1);
      const mode: DeletePlayerMode = own.length === 0 && !place && player.finalPlacing === null ? 'removed' : 'anonymised';

      // Records flagged as possible duplicates of this one: their flags are recomputed afterwards.
      const lookAlikes = (await findPossibleDuplicates(tx as unknown as Db, { name: player.name, age: player.age, sex: player.sex }, tournamentId)).filter(
        (id) => id !== playerId,
      );

      const when = new Date();
      // BUF-003 item 3: the food record goes in both modes.
      await deleteRefreshments(t as unknown as Db, playerId);
      if (mode === 'removed') {
        await t.delete(players).where(eq(players.id, playerId));
      } else {
        await t
          .update(players)
          .set({
            name: ANONYMISED_PLAYER_NAME,
            showName: true, // REG-008 item 9
            nickname: null,
            age: null,
            sex: null,
            phone: null,
            email: null,
            arrivedAt: null, // ADM-021: when they came is about the person too
            personalTokenHash: DELETED_TOKEN_HASH,
            personalTokenEncrypted: null,
            isDuplicate: false,
            updatedAt: when,
          })
          .where(eq(players.id, playerId));
      }
      for (const id of lookAlikes.sort()) await recomputeDuplicateFlag(tx as unknown as Db, id, when);
      // DET-009 item 6, PRV-004 item 4: what the SSTZ register said about them, and the searches of their name, in both modes.
      // After every player row, as the worker locks them (detection/worker.ts).
      await removeDetection(t as unknown as Db, player);

      const anonymisedAuditEntries = await anonymiseAuditEntries(
        tx as unknown as Db,
        { playerId, name: player.name, phone: player.phone, email: player.email },
        { placeholder: ANONYMISED_PLAYER_NAME, keepPlayerId: mode === 'anonymised' },
      );
      // A reply that holds the nickname (REG-008) is a reply about this player, so it holds the id too.
      for (const needle of [playerId, player.name, player.phone, player.email]) {
        if (needle && needle.trim() !== '') await clearRepliesMentioning(tx as unknown as Db, needle.trim());
      }

      // PRV-004 item 3: who, what, when and the outcome; no name, no contact, and no id of a removed record.
      await auditService.record(tx as unknown as Db, {
        who: actorWho,
        what: 'player.delete',
        playerId: mode === 'anonymised' ? playerId : null,
        before: null,
        after: { mode, anonymisedAuditEntries },
      });

      // Live events (same transaction): screens that show the name refresh.
      if (mode === 'anonymised') {
        const tablesOf = (list: typeof own) => [...new Set(list.map((m) => m.tableId).filter((x): x is string => !!x))].sort();
        const shown = tablesOf(own);
        if (shown.length > 0) await emitRefresh(t, shown, 'match');
        const queued = tablesOf(own.filter((m) => UNPLAYED.includes(m.status)));
        if (queued.length > 0) await emitQueueChanged(t, queued);
        if (place || own.some((m) => m.stage === 'group')) await emitRefresh(t, { tournamentId }, 'standings');
        if (own.some((m) => m.stage !== 'group') || player.finalPlacing !== null) {
          await emitRefresh(t, { tournamentId }, 'bracket');
        }
      }

      return { mode, anonymisedAuditEntries };
    };

    if (!options.requestId) return run();
    // As in mergePlayers: the reply is stored in this transaction after the registration lock; routes pass
    // the middleware's own service so its claim is recognised.
    const service = options.idempotency?.service ?? createIdempotencyService(db);
    const route = options.idempotency?.route ?? routeKey('POST', `/api/admin/players/${playerId}/delete`);
    const out = await service.checkAndStore(options.requestId, route, async () => ({ status: 200, body: await run() }), tx as unknown as Db);
    return out.body as DeletePlayerResult;
  });
}
