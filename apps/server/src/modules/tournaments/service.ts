import { count, eq, ne, sql } from 'drizzle-orm';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import type { ConsoleUser } from '../../lib/admin-middleware.js';
import { generateTournamentId } from '../../lib/current-tournament.js';
import { tournaments, type Tournament, type TournamentStatus } from '../tournament/schema.js';
import { user } from '../auth/schema.js';
import { players } from '../registration/schema.js';
import { auditEntries } from '../audit/schema.js';
import { divisionsService } from '../divisions/service.js';

/** The Postgres collation every Slovak sort uses (I18N-005). */
const SK = sql.raw('"sk_sk_icu"');

/** A row of the console's tournament list (ADM-011 item 1); `ownerEmail` only for a platform admin (ADM-010 item 1). */
export interface ConsoleTournament {
  id: string;
  name: string;
  date: string;
  venue: string;
  status: TournamentStatus;
  ownerEmail?: string | null;
}

/** A row of `/turnaje` (DSH-009 item 3, PRV-001 item 4): the id, name, venue and date, nothing else. */
export interface PublicTournamentListItem {
  id: string;
  name: string;
  venue: string;
  date: string;
}

/** What the console shows of one tournament after an action: never a hash, the settings or a key. */
function consoleView(row: Tournament): ConsoleTournament {
  return { id: row.id, name: row.name, date: row.date, venue: row.venue, status: row.status };
}

/**
 * One audit entry about a tournament (ADM-012 item 3, ADM-011 item 5): who, what, before and after,
 * with the tournament's id, in the caller's transaction. Written here rather than through the audit
 * service, whose record does not take a tournament id yet; the values are the console's public fields
 * (name, date, venue, state), so nothing needs redacting.
 */
async function audit(tx: Db, entry: { tournamentId: string; who: string; what: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null }) {
  await tx.insert(auditEntries).values(entry);
}

/**
 * ADM-011 items 1 and 6: an organiser's own tournaments, or every tournament for a platform admin
 * (with its owner's email, ADM-010 item 1), sorted by date (newest first), then by name with Slovak
 * collation. Archived tournaments stay in the list with their state.
 */
export async function listConsoleTournaments(db: Db, actor: Pick<ConsoleUser, 'id' | 'role'>): Promise<ConsoleTournament[]> {
  const order = [sql`${tournaments.date} DESC`, sql`${tournaments.name} COLLATE ${SK} ASC`, sql`${tournaments.id} ASC`];
  if (actor.role === 'platform_admin') {
    const rows = await db
      .select({ id: tournaments.id, name: tournaments.name, date: tournaments.date, venue: tournaments.venue, status: tournaments.status, ownerEmail: user.email })
      .from(tournaments)
      .leftJoin(user, eq(user.id, tournaments.ownerId))
      .orderBy(...order);
    return rows;
  }
  return db
    .select({ id: tournaments.id, name: tournaments.name, date: tournaments.date, venue: tournaments.venue, status: tournaments.status })
    .from(tournaments)
    .where(eq(tournaments.ownerId, actor.id))
    .orderBy(...order);
}

/**
 * ADM-011 item 2, ADM-010 item 5: a new tournament in Draft, owned by the signing-in account, with a
 * generated id (ADM-002 items 3 and 4) and the default divisions (DIV-001), audited. The caller has
 * already checked that the account is approved (`requireApprovedAccount`).
 */
export async function createTournament(
  db: Db,
  actor: Pick<ConsoleUser, 'id' | 'email'>,
  input: { name: string; date: string; venue: string },
): Promise<ConsoleTournament> {
  return db.transaction(async (tx) => {
    const id = generateTournamentId();
    const [row] = await tx
      .insert(tournaments)
      .values({ id, name: input.name, date: input.date, venue: input.venue, status: 'Draft', settings: '{}', refereePinHash: 'default_pin_hash', pinVersion: 1, ownerId: actor.id })
      .returning();
    await divisionsService.createDefaultDivisions(tx as unknown as Db, id, actor.email);
    const view = consoleView(row!);
    await audit(tx as unknown as Db, { tournamentId: id, who: actor.email, what: 'tournament.create', before: null, after: { name: view.name, date: view.date, venue: view.venue, status: view.status } });
    return view;
  });
}

/** Moves a tournament from one state to another under a row lock, audited; any other state is `409 INVALID_STATE`. */
async function moveState(db: Db, tournamentId: string, from: TournamentStatus, to: TournamentStatus, what: string, actorEmail: string): Promise<ConsoleTournament> {
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(tournaments).where(eq(tournaments.id, tournamentId)).for('update').limit(1);
    if (!before) throw new AppError(404, ERROR_CODES.NOT_FOUND);
    if (before.status !== from) throw new AppError(409, ERROR_CODES.INVALID_STATE, 'status');
    const [after] = await tx.update(tournaments).set({ status: to }).where(eq(tournaments.id, tournamentId)).returning();
    await audit(tx as unknown as Db, { tournamentId, who: actorEmail, what, before: { name: before.name, status: before.status }, after: { name: after!.name, status: after!.status } });
    return consoleView(after!);
  });
}

/** ADM-012 item 1: only a Completed tournament is archived. Its data and URLs stay. */
export function archiveTournament(db: Db, tournamentId: string, actorEmail: string) {
  return moveState(db, tournamentId, 'Completed', 'Archived', 'tournament.archive', actorEmail);
}

/** ADM-012 item 6: an archived tournament returns to Completed (the route lets only a platform admin call it). */
export function unarchiveTournament(db: Db, tournamentId: string, actorEmail: string) {
  return moveState(db, tournamentId, 'Archived', 'Completed', 'tournament.unarchive', actorEmail);
}

/**
 * ADM-012 items 2 to 4: only a Draft tournament without any player (in any status) is deleted; its
 * divisions and tables go with it (their foreign keys cascade). The audit entry stays (no foreign key)
 * and names who deleted which tournament. Players are never deleted here: a tournament with one is
 * refused, and a player added at the same moment makes the delete fail on the players' foreign key,
 * which is refused the same way.
 */
export async function deleteTournament(db: Db, tournamentId: string, actorEmail: string): Promise<{ id: string; deleted: true }> {
  try {
    return await db.transaction(async (tx) => {
      const [before] = await tx.select().from(tournaments).where(eq(tournaments.id, tournamentId)).for('update').limit(1);
      if (!before) throw new AppError(404, ERROR_CODES.NOT_FOUND);
      if (before.status !== 'Draft') throw new AppError(409, ERROR_CODES.INVALID_STATE, 'status');
      const [{ n } = { n: 0 }] = await tx.select({ n: count() }).from(players).where(eq(players.tournamentId, tournamentId));
      if (n > 0) throw new AppError(409, ERROR_CODES.INVALID_STATE, 'players');
      await tx.delete(tournaments).where(eq(tournaments.id, tournamentId));
      await audit(tx as unknown as Db, { tournamentId, who: actorEmail, what: 'tournament.delete', before: { name: before.name, date: before.date, venue: before.venue, status: before.status }, after: null });
      return { id: tournamentId, deleted: true as const };
    });
  } catch (err) {
    if (isForeignKeyViolation(err)) throw new AppError(409, ERROR_CODES.INVALID_STATE, 'players');
    throw err;
  }
}

function isForeignKeyViolation(err: unknown): boolean {
  for (let e: unknown = err; e && typeof e === 'object'; e = (e as { cause?: unknown }).cause) {
    if ((e as { code?: unknown }).code === '23503') return true;
  }
  return false;
}

/**
 * DSH-009 items 1, 3 and 4: every tournament that is not archived (a deleted one no longer exists),
 * whatever its state, as id, name, venue and date only; newest date first, then name in Slovak order.
 */
export async function listPublicTournaments(db: Db): Promise<PublicTournamentListItem[]> {
  return db
    .select({ id: tournaments.id, name: tournaments.name, venue: tournaments.venue, date: tournaments.date })
    .from(tournaments)
    .where(ne(tournaments.status, 'Archived'))
    .orderBy(sql`${tournaments.date} DESC`, sql`${tournaments.name} COLLATE ${SK} ASC`, sql`${tournaments.id} ASC`);
}

/**
 * DSH-010 items 1 and 2 (API side): one tournament's public header by id, archived ones included;
 * `null` (the route answers `404 NOT_FOUND`) for an unknown or deleted id.
 */
export async function getPublicTournamentById(db: Db, tournamentId: string): Promise<PublicTournamentListItem | null> {
  const [row] = await db
    .select({ id: tournaments.id, name: tournaments.name, venue: tournaments.venue, date: tournaments.date })
    .from(tournaments)
    .where(eq(tournaments.id, tournamentId))
    .limit(1);
  return row ?? null;
}
