import { and, eq, isNull, lt, ne, or, inArray, type SQL } from 'drizzle-orm';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { auditService, latestPlayerEntry } from '../audit/service.js';
import { licenceStatus, matchRegistry } from '@tournaments/rules';
import { DELETED_TOKEN_HASH, memberStateOf, players, type Player } from '../registration/schema.js';
import { lockRegistrations, setMemberState } from '../registration/service.js';
import { tournaments } from '../tournament/schema.js';
import { enqueue, nudgeQueue, unqueue } from './queue.js';
import { playerDetections, type PlayerDetection } from './schema.js';
import { refreshLicences, registryPlayer } from './result.js';
import { forgetSearches } from './search-cache.js';
import { searchTerms } from './search-plan.js';
import type { DecisionInput } from './validation.js';

/**
 * What the organiser does by hand (DET-006 items 7 and 10, DET-011 items 2, 4 and 5). Each action is one transaction with its
 * audit entry, which holds the player's id and what was changed, never a name, a number or a birth year (DET-011 item 7).
 */
export interface DetectionActor {
  tournamentId: string;
  who: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Locks the tournament's row and reads the switch. The lock is the weaker one, because a new player or category needs the key of
 * the row: a stronger one would hold them up. While it is off nothing is sent
 * (DET-001 item 6), so nothing can be asked for either.
 */
async function lockTournament(tx: Db, tournamentId: string): Promise<{ detectionOn: boolean }> {
  const [row] = await tx.select({ detectionOn: tournaments.detectionOn }).from(tournaments).where(eq(tournaments.id, tournamentId)).for('no key update');
  if (!row) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  return row;
}
async function requireOn(tx: Db, tournamentId: string): Promise<void> {
  if (!(await lockTournament(tx, tournamentId)).detectionOn) throw new AppError(409, ERROR_CODES.INVALID_STATE, 'detectionOn');
}

/** The player, then their check: the order of the worker. A player of another tournament or a deleted one is not found. */
async function lockPlayer(tx: Db, tournamentId: string, playerId: string): Promise<{ player: Player; detection: PlayerDetection }> {
  const [player] = await tx.select().from(players).where(and(eq(players.id, playerId), eq(players.tournamentId, tournamentId))).for('update');
  if (!player || player.personalTokenHash === DELETED_TOKEN_HASH) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  await tx.insert(playerDetections).values({ playerId }).onConflictDoNothing();
  const [detection] = await tx.select().from(playerDetections).where(eq(playerDetections.playerId, playerId)).for('update');
  return { player, detection: detection! };
}

/**
 * The tournament's players who may be queued by themselves and fit; one set by hand is left alone (DET-011 items 4 and 6). Their
 * rows are locked first, in one order: a new row in the queue needs its player's key, and waiting for that with other rows already
 * written could end in a deadlock with an edit of the same player.
 */
async function checkableIds(tx: Db, tournamentId: string, which: SQL | undefined): Promise<string[]> {
  const rows = await tx
    .select({ id: players.id })
    .from(players)
    .leftJoin(playerDetections, eq(playerDetections.playerId, players.id))
    .where(
      and(
        eq(players.tournamentId, tournamentId),
        ne(players.status, 'withdrawn'),
        ne(players.personalTokenHash, DELETED_TOKEN_HASH),
        or(isNull(playerDetections.playerId), and(isNull(playerDetections.decision), eq(playerDetections.autoCheck, true), which)),
      ),
    )
    .orderBy(players.id)
    .for('key share', { of: players });
  return rows.map((row) => row.id);
}

/** DET-001 item 3: "Skontrolovať všetkých". Only players without a decision whose result is missing, failed or too old. */
export async function checkAll(db: Db, actor: DetectionActor, cacheDays: number, now: Date = new Date()): Promise<{ queued: number }> {
  return db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    await lockRegistrations(tx); // many players at once: never beside a deletion, a merge or an import
    await requireOn(tx, actor.tournamentId);
    const old = lt(playerDetections.checkedAt, new Date(now.getTime() - cacheDays * DAY_MS));
    const ids = await checkableIds(tx, actor.tournamentId, or(inArray(playerDetections.state, ['unchecked', 'manual_review']), and(ne(playerDetections.state, 'waiting'), old)));
    const queued = await enqueue(tx, ids, now);
    await nudgeQueue(tx); // a person asks again: a stopped queue goes on (DET-003 item 5)
    await auditService.record(tx, { who: actor.who, what: 'detection.check_all', tournamentId: actor.tournamentId, before: null, after: { players: queued } });
    return { queued };
  });
}

/** DET-001 item 4: "Skontrolovať znova". The stored searches of the name are not used, so they go first. */
export async function checkPlayer(db: Db, actor: DetectionActor, playerId: string, now: Date = new Date()): Promise<void> {
  await db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    await requireOn(tx, actor.tournamentId);
    const { player } = await lockPlayer(tx, actor.tournamentId, playerId);
    if (player.status === 'withdrawn') throw new AppError(409, ERROR_CODES.INVALID_STATE, 'status');
    await forgetSearches(tx, searchTerms(player.name));
    await enqueue(tx, [playerId], now);
    await nudgeQueue(tx);
    await auditService.record(tx, { who: actor.who, what: 'detection.check', playerId, before: null, after: null });
  });
}

/** DET-006 item 10: "Spustiť teraz". It adds nobody. */
export async function runNow(db: Db, actor: DetectionActor): Promise<void> {
  await db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    await requireOn(tx, actor.tournamentId);
    await nudgeQueue(tx);
    await auditService.record(tx, { who: actor.who, what: 'detection.run', tournamentId: actor.tournamentId, before: null, after: null });
  });
}

/**
 * DET-011 item 5: the switch of the tournament. Off empties its queue and keeps what was found; on queues the players who
 * have no result.
 */
export async function setDetectionOn(db: Db, actor: DetectionActor, on: boolean, now: Date = new Date()): Promise<{ detectionOn: boolean; queued: number }> {
  return db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    await lockRegistrations(tx);
    const before = await lockTournament(tx, actor.tournamentId);
    if (before.detectionOn === on) return { detectionOn: on, queued: 0 };
    await tx.update(tournaments).set({ detectionOn: on }).where(eq(tournaments.id, actor.tournamentId));
    let queued = 0;
    if (on) {
      queued = await enqueue(tx, await checkableIds(tx, actor.tournamentId, eq(playerDetections.state, 'unchecked')), now);
    } else {
      const own = tx.select({ id: players.id }).from(players).where(eq(players.tournamentId, actor.tournamentId));
      await unqueue(tx, inArray(playerDetections.playerId, own));
    }
    await auditService.record(tx, { who: actor.who, what: 'detection.switch', tournamentId: actor.tournamentId, before: { on: before.detectionOn }, after: { on } });
    return { detectionOn: on, queued };
  });
}

const licenceName = (override: boolean | null) => (override === null ? 'register' : override ? 'active' : 'inactive');

/** DET-011 item 2: "Podľa registra / Aktívna / Neaktívna". It works for every player, whatever the check found. */
export async function setLicenceOverride(db: Db, actor: DetectionActor, playerId: string, override: boolean | null): Promise<void> {
  await db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    const { detection } = await lockPlayer(tx, actor.tournamentId, playerId);
    if (detection.licenceOverride === override) return;
    await tx.update(playerDetections).set({ licenceOverride: override }).where(eq(playerDetections.playerId, playerId));
    await auditService.record(tx, {
      who: actor.who, what: 'detection.licence', playerId, before: { licence: licenceName(detection.licenceOverride) }, after: { licence: licenceName(override) },
    });
  });
}

/** DET-011 item 4: "Overovať automaticky". Off also takes the player out of the queue; on queues them when they have no result. */
export async function setAutoCheck(db: Db, actor: DetectionActor, playerId: string, on: boolean, now: Date = new Date()): Promise<void> {
  await db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    const { detectionOn } = await lockTournament(tx, actor.tournamentId);
    const { player, detection } = await lockPlayer(tx, actor.tournamentId, playerId);
    if (detection.autoCheck === on) return;
    await tx.update(playerDetections).set({ autoCheck: on }).where(eq(playerDetections.playerId, playerId));
    if (!on) await unqueue(tx, eq(playerDetections.playerId, playerId));
    else if (detectionOn && detection.state === 'unchecked' && detection.decision === null && player.status !== 'withdrawn') await enqueue(tx, [playerId], now);
    await auditService.record(tx, { who: actor.who, what: 'detection.auto_check', playerId, before: { on: detection.autoCheck }, after: { on } });
  });
}

type Confirmation = Extract<DecisionInput, { decision: 'confirmed' }>;

/** DET-008 item 1: whether the confirmed person's licence counts as active. What was set by hand wins (DET-011 item 2). */
function confirmedActive(player: Player, detection: PlayerDetection | null, input: Confirmation, date: string): boolean {
  const found = matchRegistry(registryPlayer(player), detection?.people ?? [], date).matches;
  const chosen = input.number === undefined ? undefined : found.find((match) => match.person.number === input.number);
  // DET-008 item 7: a number that is no longer among the found people is refused, unless it was typed in by hand.
  if (input.number !== undefined && !chosen && input.typed !== true) throw new AppError(409, ERROR_CODES.CONFLICT, 'number');
  if (detection && detection.licenceOverride !== null) return detection.licenceOverride;
  return chosen !== undefined && licenceStatus(chosen.person.licenceUntil, date) === 'valid';
}

/** A decision is taken back before another is made; the screen offers nothing else. */
function requireUndecided(detection: PlayerDetection | null): void {
  if (detection?.decision) throw new AppError(409, ERROR_CODES.CONFLICT, 'decision');
}

async function readPlayer(tx: Db, tournamentId: string, playerId: string): Promise<{ player: Player; detection: PlayerDetection | null }> {
  const [row] = await tx
    .select({ player: players, detection: playerDetections })
    .from(players)
    .leftJoin(playerDetections, eq(playerDetections.playerId, players.id))
    .where(and(eq(players.id, playerId), eq(players.tournamentId, tournamentId)));
  if (!row || row.player.personalTokenHash === DELETED_TOKEN_HASH) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  return row;
}

/**
 * DET-008: "Potvrdiť", "Iná osoba" and taking either back. Confirming a person with an active licence sets the player to
 * "SSTZ" in the same transaction; when the state's own rules refuse, nothing is stored (item 1). Taking back a confirmation
 * that did so sets the player to "Off" again (item 3); the decision's audit entry says whether it did.
 *
 * The state is changed first: its locks (registrations, divisions, queues, then the player) come before the player's row
 * here, and what was read without a lock is checked again afterwards.
 */
export async function decide(db: Db, actor: DetectionActor, playerId: string, input: DecisionInput, now: Date = new Date()): Promise<void> {
  await db.transaction(async (raw) => {
    const tx = raw as unknown as Db;
    await lockRegistrations(tx);
    const [tournament] = await tx.select({ date: tournaments.date }).from(tournaments).where(eq(tournaments.id, actor.tournamentId));
    if (!tournament) throw new AppError(404, ERROR_CODES.NOT_FOUND);
    const first = await readPlayer(tx, actor.tournamentId, playerId);
    const state = memberStateOf(first.player);

    let movedToSstz = false;
    let active = false;
    if (input.decision === 'confirmed') {
      requireUndecided(first.detection);
      active = confirmedActive(first.player, first.detection, input, tournament.date);
      // The screen may be old: never do something else than the tapped button said.
      if (active !== input.sstz) throw new AppError(409, ERROR_CODES.CONFLICT, 'sstz');
      if (active && state !== 'sstz') {
        if (state === 'club' && input.confirmClub !== true) throw new AppError(409, ERROR_CODES.INVALID_STATE, 'club');
        await setMemberState(tx, playerId, 'sstz', actor.who, actor.tournamentId);
        movedToSstz = true;
      }
    } else if (input.decision === null && first.detection?.decision === 'confirmed' && state === 'sstz') {
      const made = await latestPlayerEntry(tx, playerId, 'detection.decision');
      if (made?.movedToSstz === true) await setMemberState(tx, playerId, 'off', actor.who, actor.tournamentId);
    }

    const { player, detection } = await lockPlayer(tx, actor.tournamentId, playerId);
    if (input.decision === null) {
      if (detection.decision === null) return;
      await tx.update(playerDetections).set({ decision: null, decidedNumbers: [], decidedAt: null }).where(eq(playerDetections.playerId, playerId));
    } else {
      requireUndecided(detection);
      let numbers: string[];
      if (input.decision === 'confirmed') {
        // A check that finished meanwhile may have changed what the choice was made on.
        if (confirmedActive(player, detection, input, tournament.date) !== active) throw new AppError(409, ERROR_CODES.CONFLICT, 'number');
        numbers = input.number === undefined ? [] : [input.number];
      } else {
        // DET-008 item 2: all people found, with those rejected before; a later check that finds another number asks again.
        numbers = [...new Set([...detection.decidedNumbers, ...detection.people.map((person) => person.number)])];
      }
      await tx
        .update(playerDetections)
        .set({ decision: input.decision, decidedNumbers: numbers, decidedAt: now, licenceUntil: null, licenceActive: null })
        .where(eq(playerDetections.playerId, playerId));
    }
    await refreshLicences(tx, { playerIds: [playerId] });
    await auditService.record(tx, {
      who: actor.who,
      what: 'detection.decision',
      playerId,
      before: { decision: detection.decision },
      after: { decision: input.decision, ...(movedToSstz ? { movedToSstz: true } : {}) },
    });
  });
}
