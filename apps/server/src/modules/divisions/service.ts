import { and, eq, inArray, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { groups, groupMemberships } from './group-schema.js';
import type { Db } from '../../lib/db.js';
import { divisions, type Division } from './schema.js';
import { auditService } from '../audit/service.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { getAdminPlayers, latestPhase, lockRegistrations, updatePlayersDivision } from '../registration/service.js';
import type { CreateDivisionInput, UpdateDivisionInput, MergeDivisionsInput, SplitDivisionInput, UpdateDivisionStageInput, RunDrawInput, StartDivisionInput, MovePlayersInput, SwapPlayersInput, MovePlayerInput, LockGroupsInput, AcceptSplitInput, PlacePlayerInput, PinPlayerInput, PinGroupInput } from './validation.js';
import { players } from '../registration/schema.js';
import * as rules from '@tournaments/rules';
import { listDivisionGroupsWithMembers, type AdminGroupWithMembers } from './groups-read.js';
import type { DivisionRule, PlayerProfile } from '@tournaments/rules';
import { matches } from '../scoring/schema.js';
import { resolveMatchBestOf } from '../scoring/service.js';
import { lockTableQueues, refillTableQueues } from '../tables/service.js';
import type { DbTransaction } from '../../lib/events.js';
import { needsRelocation, relocatePlayerAfterLock, relocatePlayersAfterLock } from './relocate.js';
import { currentTournamentId } from '../../lib/current-tournament.js';

export interface PlacedMembership {
  id: string;
  /** null when releasing a placement removed the place (before any draw). */
  groupId: string | null;
  playerId: string;
  position: number;
  pinned: boolean;
  preAssigned: boolean;
}

/** DIV-012 item 3 (#1317): the answer of "Vytvoriť ďalšiu fázu" (counts and ids only). */
export interface NextPhaseResult {
  phase: number;
  movedPlayerCount: number;
  movedDivisionCount: number;
  createdDivisionId: string | null;
}

export interface DivisionsService {
  listDivisions(db: Db, tournamentId?: string): Promise<Division[]>;
  createDivision(db: Db, input: CreateDivisionInput, actorWho?: string): Promise<Division>;
  updateDivision(db: Db, id: string, input: UpdateDivisionInput, actorWho?: string): Promise<Division>;
  deleteDivision(db: Db, id: string, actorWho?: string): Promise<void>;
  mergeDivisions(db: Db, input: MergeDivisionsInput, actorWho?: string): Promise<Division>;
  splitDivision(db: Db, input: SplitDivisionInput, actorWho?: string): Promise<Division>;
  updateDivisionStage(db: Db, id: string, input: UpdateDivisionStageInput, actorWho?: string): Promise<{ division: Division; lockedSummary: { groupsLocked: boolean; registrationClosed: boolean; startTimeRecorded: boolean } }>;
  startDivision(db: Db, divisionId: string, input?: StartDivisionInput, actorWho?: string): Promise<{
    division: Division;
    groups: Array<{ id: string; name: string; pinned: boolean; locked: boolean }>;
    memberships: Array<{ id: string; groupId: string; playerId: string; position: number; pinned: boolean; preAssigned: boolean }>;
    unevenWarning?: string;
    lockedSummary: { groupsLocked: boolean; registrationClosed: boolean; startTimeRecorded: boolean };
  }>;
  createDefaultDivisions(db: Db, tournamentId?: string, actorWho?: string): Promise<Division[]>;
  createNextPhase(db: Db, tournamentId?: string, actorWho?: string): Promise<NextPhaseResult>;
  removePlayerFromUnlockedGroup(db: Db, playerId: string): Promise<{ unlocked: boolean }>;
  listGroupsWithMembers(db: Db, divisionId: string): Promise<AdminGroupWithMembers[]>;
  getDivisionGroupSizes(db: Db, divisionId: string): Promise<{
    playerCount: number;
    groupSizes: readonly number[];
    smallDivisionOptions: readonly rules.SmallDivisionOption[];
  }>;
  runDivisionDraw(db: Db, divisionId: string, input?: RunDrawInput, actorWho?: string): Promise<{
    groups: Array<{ id: string; name: string; pinned: boolean; locked: boolean }>;
    memberships: Array<{ id: string; groupId: string; playerId: string; position: number; pinned: boolean; preAssigned: boolean }>;
    unevenWarning?: string;
  }>;
  movePlayersDivision(db: Db, input: MovePlayersInput, actorWho?: string): Promise<{ movedCount: number; unevenWarning?: string }>;
  swapPlayers(db: Db, input: SwapPlayersInput, actorWho?: string): Promise<{ success: true; unevenWarning?: string }>;
  movePlayer(db: Db, input: MovePlayerInput, actorWho?: string): Promise<{ success: true; unevenWarning?: string }>;
  lockDivisionGroupsAndGenerateFixtures(db: Db, divisionId: string, input?: LockGroupsInput, actorWho?: string): Promise<{
    groups: Array<{ id: string; name: string; locked: boolean }>;
    matchesCount: number;
  }>;
  placePlayerInGroup(db: Db, divisionId: string, input: PlacePlayerInput, actorWho?: string): Promise<PlacedMembership>;
  setPlayerPin(db: Db, divisionId: string, input: PinPlayerInput, actorWho?: string): Promise<PlacedMembership>;
  setGroupPin(db: Db, divisionId: string, input: PinGroupInput, actorWho?: string): Promise<{ id: string; name: string; pinned: boolean }>;
  getDivisionSuggestion(db: Db, tournamentId?: string, options?: { includeAssigned?: boolean }): Promise<{
    assignments: Array<{ playerId: string; divisionId: string }>;
    counts: Array<{ divisionId: string; count: number }>;
    unplaced: string[];
    flagged: string[];
    fitsTwo: string[];
  }>;
  acceptDivisionSplit(db: Db, input: AcceptSplitInput, actorWho?: string): Promise<{
    assignedCount: number;
    manualCount: number;
    skippedManual: string[];
    assignments: Array<{ playerId: string; divisionId: string | null; manual: boolean }>;
  }>;
}

function normalizeSexForRules(sex: string): 'male' | 'female' {
  if (sex === 'M' || sex === 'male') return 'male';
  if (sex === 'F' || sex === 'female') return 'female';
  return sex as 'male' | 'female';
}

/**
 * Computes rule-based split suggestions for eligible active players against open (pool-stage, ungrouped) divisions.
 * Strictly excludes players with `divisionManual = true` (DIV-002 AC3) and started/grouped divisions (REG-006 AC3).
 */
async function computeDivisionSuggestion(
  db: Db,
  tournamentId: string,
  options: { includeAssigned?: boolean; phase?: number } = {}
) {
  // DIV-012 item 4 (#1317): with a phase, only that phase's divisions and players take part.
  const divisionRows = (await db.select().from(divisions).where(eq(divisions.tournamentId, tournamentId))).filter(
    (d) => options.phase === undefined || d.phase === options.phase
  );
  const divisionById = new Map(divisionRows.map((d) => [d.id, d]));

  // Only a draw closes a division to the split; players placed on purpose do not (DIV-006).
  const divisionsWithGroups = await drawnDivisionIds(db, divisionRows);

  const openDivisions = divisionRows.filter(
    (d) => d.stage === 'pool' && !divisionsWithGroups.has(d.id)
  );
  const openDivisionIds = new Set(openDivisions.map((d) => d.id));

  const allPlayers = await getAdminPlayers(db, {}, tournamentId);
  const activePlayers = allPlayers.filter((p) => p.status === 'active');

  const eligiblePlayers = activePlayers.filter((p) => {
    if (p.divisionManual) return false;
    if (options.phase !== undefined && p.phase !== options.phase) return false;
    if (options.includeAssigned) {
      return p.divisionId === null || openDivisionIds.has(p.divisionId);
    }
    return p.divisionId === null;
  });

  // DIV-002 AC5: "listed first" breaks a tie between overlapping divisions of equal width, so list
  // them as the divisions screen does (`sortDivisions`): by name, Slovak collation.
  const collator = new Intl.Collator('sk');
  const listed = [...openDivisions].sort((a, b) => collator.compare(a.name, b.name));
  const divisionRules: DivisionRule[] = listed.map((d) => ({
    id: d.id,
    name: d.name,
    minAge: d.minAge,
    maxAge: d.maxAge,
    sex: d.sexRule as 'male' | 'female' | 'any',
  }));

  // A player whose age or sex was removed after an event (PRV-003) is never placed by a guess: left out of
  // the split and reported as unplaced.
  const playerProfiles: PlayerProfile[] = [];
  const withoutProfile: string[] = [];
  for (const p of eligiblePlayers) {
    if (p.age === null || p.sex === null) {
      withoutProfile.push(p.id);
    } else {
      // ADM-018, DIV-001 item 6: a club player under 18 is placed in an adult division only (`suggestSplit`).
      playerProfiles.push({ id: p.id, name: p.name, age: p.age, sex: normalizeSexForRules(p.sex), clubPlayer: p.clubPlayer });
    }
  }

  const suggested = rules.suggestSplit(playerProfiles, divisionRules);
  const result = { ...suggested, unplaced: [...suggested.unplaced, ...withoutProfile] };

  return {
    divisionById,
    openDivisionIds,
    allPlayers,
    result,
  };
}

/** Every division of the tournament, plus any extra ids (a division about to be created), locked in sorted order. */
async function lockTournamentDivisions(tx: Db, tournamentId: string, extraIds: ReadonlyArray<string> = []): Promise<void> {
  const read = async () =>
    [...new Set([...(await tx.select({ id: divisions.id }).from(divisions).where(eq(divisions.tournamentId, tournamentId))).map((d) => d.id), ...extraIds])].sort();
  // As withdrawInTx: a division created between the read and the locks is locked on the next round.
  let ids = await read();
  for (;;) {
    await lockDivisions(tx, ids);
    const again = await read();
    if (again.length === ids.length && again.every((id, i) => id === ids[i])) return;
    ids = again;
  }
}

/**
 * DIV-001 item 6 (#1273): after a timeline edit (range, sex rule, create, merge, split) is saved, every active player
 * in an open division (stage `pool`, not drawn) whose age and sex now fit another open division moves there, in the
 * same transaction. The target comes from the rules' `suggestSplit` (narrowest range, tie: listed first, DIV-002
 * item 5). A manual move is kept (DIV-002 item 3), and so is a player placed in a group by hand (DIV-006: placed
 * and pinned players stay); a player who fits no division stays put, and a started or drawn division neither gives
 * nor takes players. The caller holds every division lock of the tournament. One audit entry
 * with counts per division and no names; none when nobody moves.
 */
async function reassignByAge(tx: Db, tournamentId: string, actorWho: string, phase: number): Promise<number> {
  const { openDivisionIds, allPlayers, result } = await computeDivisionSuggestion(tx, tournamentId, { includeAssigned: true, phase });
  const placedRows =
    openDivisionIds.size === 0
      ? []
      : await tx
          .select({ playerId: groupMemberships.playerId })
          .from(groupMemberships)
          .innerJoin(groups, eq(groupMemberships.groupId, groups.id))
          .where(inArray(groups.divisionId, [...openDivisionIds]));
  const placed = new Set(placedRows.map((r) => r.playerId));
  const byTarget = new Map<string, string[]>();
  const moved: Array<{ id: string; from: string }> = [];
  for (const p of allPlayers) {
    if (p.status !== 'active' || p.divisionManual || placed.has(p.id) || p.divisionId === null || !openDivisionIds.has(p.divisionId)) continue;
    const target = result.assignments.get(p.id);
    if (!target || target === p.divisionId || !openDivisionIds.has(target)) continue;
    byTarget.set(target, [...(byTarget.get(target) ?? []), p.id]);
    moved.push({ id: p.id, from: p.divisionId });
  }
  if (moved.length === 0) return 0;

  for (const [target, ids] of byTarget.entries()) {
    await updatePlayersDivision(tx, ids, target, { manual: false });
  }

  const counts = new Map<string, { in: number; out: number }>();
  const bump = (id: string, key: 'in' | 'out', n: number) => {
    const c = counts.get(id) ?? { in: 0, out: 0 };
    c[key] += n;
    counts.set(id, c);
  };
  for (const [target, ids] of byTarget.entries()) bump(target, 'in', ids.length);
  for (const { from } of moved) bump(from, 'out', 1);
  await auditService.record(tx, {
    who: actorWho,
    what: 'division.reassign_by_age',
    after: {
      tournamentId,
      phase,
      movedCount: moved.length,
      divisions: [...counts.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([divisionId, c]) => ({ divisionId, ...c })),
    },
  });
  return moved.length;
}

/**
 * DIV-001 item 7 and DIV-004 item 3 (#1317): the players a division in stage `pool` counts, and so takes when it starts.
 * Within the division's phase: every active player in no division or in another division in stage `pool` whose age and
 * sex fit it (narrowest range, tie by name: `suggestSplit`), plus the players it holds that count nowhere else (moved by
 * hand, placed in a group, without an age or sex, or fitting no division in stage `pool` of the phase).
 * `incoming` are the fitting players stored elsewhere; `outgoing` are its own players who now fit another pool division.
 */
async function startSet(tx: Db, div: Division): Promise<{ playerIds: string[]; incoming: string[]; outgoing: Array<{ id: string; to: string }> }> {
  const phaseDivisions = (await tx.select().from(divisions).where(eq(divisions.tournamentId, div.tournamentId))).filter(
    (d) => d.phase === div.phase && d.stage === 'pool'
  );
  const poolIds = new Set(phaseDivisions.map((d) => d.id));
  const placedRows = await tx
    .select({ playerId: groupMemberships.playerId })
    .from(groupMemberships)
    .innerJoin(groups, eq(groupMemberships.groupId, groups.id))
    .where(inArray(groups.divisionId, [...poolIds]));
  const placed = new Set(placedRows.map((r) => r.playerId));
  const collator = new Intl.Collator('sk');
  const divisionRules: DivisionRule[] = [...phaseDivisions]
    .sort((a, b) => collator.compare(a.name, b.name))
    .map((d) => ({ id: d.id, name: d.name, minAge: d.minAge, maxAge: d.maxAge, sex: d.sexRule as 'male' | 'female' | 'any' }));
  const active = (await getAdminPlayers(tx, { status: 'active' }, div.tournamentId)).filter(
    (p) => p.divisionId === div.id || (p.phase === div.phase && (p.divisionId === null || poolIds.has(p.divisionId)))
  );
  const fixed = (p: (typeof active)[number]) =>
    p.divisionManual || placed.has(p.id) || p.age === null || p.sex === null;
  const profiles: PlayerProfile[] = active
    .filter((p) => !fixed(p))
    // ADM-018, DIV-004 item 3: a club player under 18 is taken only by an adult division (`suggestSplit`).
    .map((p) => ({ id: p.id, name: p.name, age: p.age as number, sex: normalizeSexForRules(p.sex as string), clubPlayer: p.clubPlayer }));
  const { assignments } = rules.suggestSplit(profiles, divisionRules);
  const playerIds: string[] = [];
  const incoming: string[] = [];
  const outgoing: Array<{ id: string; to: string }> = [];
  for (const p of active) {
    const target = fixed(p) ? undefined : assignments.get(p.id);
    if (p.divisionId === div.id) {
      if (target !== undefined && target !== div.id) outgoing.push({ id: p.id, to: target });
      else playerIds.push(p.id);
    } else if (target === div.id) {
      playerIds.push(p.id);
      incoming.push(p.id);
    }
  }
  return { playerIds, incoming, outgoing };
}

/**
 * DIV-004 item 3 (#1317): at the start, the division stores the players `startSet` counts for it. The caller holds every
 * division lock of the tournament. Answers the counts for the start's audit entry (no names).
 */
async function takeStartSet(tx: Db, div: Division): Promise<{ takenCount: number; releasedCount: number }> {
  const { incoming, outgoing } = await startSet(tx, div);
  await updatePlayersDivision(tx, incoming, div.id, { manual: false });
  const byTarget = new Map<string, string[]>();
  for (const { id, to } of outgoing) byTarget.set(to, [...(byTarget.get(to) ?? []), id]);
  for (const [to, ids] of byTarget) await updatePlayersDivision(tx, ids, to, { manual: false });
  return { takenCount: incoming.length, releasedCount: outgoing.length };
}

/**
 * Advisory locks (transaction-scoped). LOCK ORDER, never reversed anywhere in the server:
 *   1. `players.duplicate-check` (registration), only when the function also needs a division lock
 *      (merging two players); everything else takes it alone, and no function takes it after a
 *      division or queue lock;
 *   2. division group locks `division-groups:<id>`, several at once in sorted id order (the merge of
 *      two players takes every division of the tournament, like acceptDivisionSplit);
 *   3. then `deal-table-queues:<tournamentId>` (taken by refillTableQueues and the merge, only after
 *      a division lock; the tables and tournament services take that queue lock alone, never a
 *      division lock after it);
 *   withdrawing a player (withdrawPlayer, registration/service.ts) takes the registration lock, then every division
 *   lock, then the queue lock, then the player row and his matches: the same order as the merge.
 *   Since #1317 a start (startDivision, and updateDivisionStage only from stage `pool`) takes every division lock of
 *   the tournament in sorted order, and "Vytvoriť ďalšiu fázu" (createNextPhase) takes the registration lock, then every
 *   division lock. A stage move past `pool` keeps the one division lock, because confirmBracket and completeDivision
 *   call it while they hold that lock.
 * Every function that changes a division's groups or memberships takes the division lock FIRST and
 * only then reads, so a draw, a pin, a swap, a move, a start and a group lock never interleave.
 */
export async function lockDivisions(tx: Db, divisionIds: ReadonlyArray<string | null | undefined>): Promise<void> {
  const ids = [...new Set(divisionIds.filter((id): id is string => !!id))].sort();
  for (const id of ids) {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`division-groups:${id}`}))`);
  }
}

async function lockDivisionGroups(tx: Db, divisionId: string): Promise<void> {
  await lockDivisions(tx, [divisionId]);
}

/**
 * A division is "drawn" (DIV-006) when its stage is past pool, OR any membership has
 * preAssigned = false. That flag is the stored mark of a draw: only the draw (and the keep-and-fill
 * of a start) inserts a membership with preAssigned = false, and only placing a player sets it to
 * true. Pinning, unpinning a drawn player, swapping, moving, merging, splitting and accepting a split
 * never change it, so a drawn player who is pinned later still counts as drawn, and players placed
 * by hand alone never close the division to the suggested split. One helper for the suggestion,
 * placing and unpinning.
 */
async function isDivisionDrawn(tx: Db, div: { id: string; stage: string }): Promise<boolean> {
  if (div.stage !== 'pool') return true;
  const [row] = await tx
    .select({ id: groupMemberships.id })
    .from(groupMemberships)
    .innerJoin(groups, eq(groupMemberships.groupId, groups.id))
    .where(and(eq(groups.divisionId, div.id), eq(groupMemberships.preAssigned, false)))
    .limit(1);
  return !!row;
}

/** True when every active player of the division already has a place (a start may keep that layout). */
async function everyoneHasPlace(tx: Db, divisionId: string): Promise<boolean> {
  const active = await tx.select({ id: players.id }).from(players).where(and(eq(players.divisionId, divisionId), eq(players.status, 'active')));
  if (active.length === 0) return false;
  const rows = await tx
    .select({ playerId: groupMemberships.playerId })
    .from(groupMemberships)
    .innerJoin(groups, eq(groupMemberships.groupId, groups.id))
    .where(eq(groups.divisionId, divisionId));
  const placed = new Set(rows.map((r) => r.playerId));
  return active.every((p) => placed.has(p.id));
}

async function drawnDivisionIds(tx: Db, divisionRows: ReadonlyArray<{ id: string; stage: string }>): Promise<Set<string>> {
  const out = new Set<string>();
  for (const d of divisionRows) if (await isDivisionDrawn(tx, d)) out.add(d.id);
  return out;
}

type DrawMode = 'redraw' | 'keep-and-fill';

/**
 * Generates balanced groups and memberships for a division within an active transaction.
 * - `redraw` (the admin's draw): everything that is not pre-assigned, pinned or in a pinned group is shuffled.
 * - `keep-and-fill` (start, stage change): every existing place stays; only active players without a
 *   place are drawn in, so a start never undoes the admin's draw, swaps or moves.
 * A pinned group keeps its members and is filled to its normal size (RUL-006 AC3).
 */
async function generateDivisionGroupsAndDraw(
  tx: Db,
  div: Division,
  input: { seed?: number; seedPlayerIds?: readonly string[] } = {},
  mode: DrawMode = 'redraw'
): Promise<{
  groups: Array<{ id: string; name: string; pinned: boolean; locked: boolean }>;
  memberships: Array<{ id: string; groupId: string; playerId: string; position: number; pinned: boolean; preAssigned: boolean }>;
  seed: number;
  playerCount: number;
  unevenWarning?: string;
}> {
  const keepAll = mode === 'keep-and-fill';
  await lockDivisionGroups(tx, div.id);
  const existingGroups = await tx.select().from(groups).where(eq(groups.divisionId, div.id));
  if (existingGroups.some((g) => g.locked)) {
    throw new AppError(409, ERROR_CODES.MATCH_LOCKED);
  }

  const playersList = await getAdminPlayers(tx, { status: 'active' }, div.tournamentId);
  const divisionPlayers = playersList.filter((p) => p.divisionId === div.id);
  const playerIds = divisionPlayers.map((p) => p.id);

  if (playerIds.length === 0) {
    throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'divisionId');
  }

  // Keep-and-fill never changes the number of groups: zero base sizes let fitGroupSizes spread the
  // unplaced players evenly over the existing groups, on top of the places that stay.
  const groupingSizes: readonly number[] =
    keepAll && existingGroups.length > 0
      ? existingGroups.map(() => 0)
      : rules.groupSizes(playerIds.length, { targetSize: div.groupSize, groupCount: effectiveGroupCount(div, playerIds.length) });

  const existingMemberships = await tx
    .select({
      membershipId: groupMemberships.id,
      groupId: groupMemberships.groupId,
      playerId: groupMemberships.playerId,
      position: groupMemberships.position,
      pinned: groupMemberships.pinned,
      preAssigned: groupMemberships.preAssigned,
    })
    .from(groupMemberships)
    .innerJoin(groups, eq(groupMemberships.groupId, groups.id))
    .where(eq(groups.divisionId, div.id));

  const groupRecords: Array<{ id: string; name: string; pinned: boolean; locked: boolean }> = [];
  for (let i = 0; i < groupingSizes.length; i++) {
    const groupName = `Skupina ${String.fromCharCode(65 + i)}`;
    const existingGroup = existingGroups.find((g) => g.name === groupName || g.id === `group-${div.id}-${i + 1}`);
    if (existingGroup) {
      groupRecords.push({ id: existingGroup.id, name: existingGroup.name, pinned: existingGroup.pinned, locked: existingGroup.locked });
    } else {
      const newGroupId = randomUUID();
      await tx.insert(groups).values({ id: newGroupId, divisionId: div.id, name: groupName, pinned: false, locked: false });
      groupRecords.push({ id: newGroupId, name: groupName, pinned: false, locked: false });
    }
  }

  const seed = input.seed ?? Math.floor(Math.random() * 1000000);
  const rng = rules.createMulberry32(seed);

  // Players that stay put: placed (pre-assigned), pinned, or members of a pinned group (DIV-006 AC2);
  // in keep-and-fill mode every existing place stays.
  const activeIds = new Set(playerIds);
  const groupById = new Map(existingGroups.map((g) => [g.id, g]));
  const flagsByPlayer = new Map<string, { pinned: boolean; preAssigned: boolean }>();
  const fixedAssignments: Array<{ playerId: string; groupId: string; pinned: boolean }> = [];
  const fixedCounts = groupRecords.map(() => 0);
  const placedPlayers = new Set<string>();
  const maxPosition = new Map<string, number>();
  for (const m of existingMemberships) {
    if (!activeIds.has(m.playerId)) continue; // withdrawn or moved players lose their place and pin
    const gIndex = groupRecords.findIndex((g) => g.id === m.groupId);
    const fixed = keepAll || m.pinned || m.preAssigned || (groupById.get(m.groupId)?.pinned ?? false);
    if (gIndex < 0) {
      // A group that the new group count would remove still holds players that must stay.
      if (fixed) throw new AppError(409, ERROR_CODES.CONFLICT, 'groupId');
      continue;
    }
    placedPlayers.add(m.playerId);
    maxPosition.set(m.groupId, Math.max(maxPosition.get(m.groupId) ?? 0, m.position));
    if (fixed) {
      fixedCounts[gIndex] += 1;
      flagsByPlayer.set(m.playerId, { pinned: m.pinned, preAssigned: m.preAssigned });
      fixedAssignments.push({ playerId: m.playerId, groupId: `group-${gIndex + 1}`, pinned: true });
    }
  }
  const drawSizes = rules.fitGroupSizes(groupingSizes, playerIds.length, fixedCounts);
  if (!drawSizes) {
    throw new AppError(409, ERROR_CODES.CONFLICT, 'groupId');
  }

  // DIV-011: seeds are placed first in snake order; a seed that is not an active player of this
  // division, is named twice, or is pinned / pre-assigned is refused (AC4).
  const seeds = input.seedPlayerIds ?? [];
  if (rules.checkSeeds(seeds, playerIds, fixedAssignments.map((a) => a.playerId))) {
    throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'seeds');
  }
  let drawResult: readonly rules.PlayerAssignment[];
  try {
    drawResult = rules.drawGroups(playerIds, drawSizes, rng, {
      existingAssignments: fixedAssignments,
      seeds,
    });
  } catch (e) {
    if (e instanceof rules.InvalidSeedsError) throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'seeds');
    throw e;
  }
  // DIV-011 AC6: a seeded player is pinned in its group, so a later re-shuffle keeps it there.
  for (const id of seeds) flagsByPlayer.set(id, { pinned: true, preAssigned: false });

  if (keepAll) {
    // Only players that are no longer active in this division lose their place.
    const staleIds = existingMemberships.filter((m) => !activeIds.has(m.playerId)).map((m) => m.membershipId);
    if (staleIds.length > 0) await tx.delete(groupMemberships).where(inArray(groupMemberships.id, staleIds));
  } else {
    for (const eg of existingGroups) {
      await tx.delete(groupMemberships).where(eq(groupMemberships.groupId, eg.id));
    }
  }
  // Remove any obsolete unlocked groups if the group count decreased
  const keptGroupIds = new Set(groupRecords.map((g) => g.id));
  for (const eg of existingGroups) {
    if (!keptGroupIds.has(eg.id)) {
      await tx.delete(groups).where(eq(groups.id, eg.id));
    }
  }

  const positionCounters = new Map<string, number>(keepAll ? maxPosition : []);
  for (const assign of drawResult) {
    if (keepAll && placedPlayers.has(assign.playerId)) continue;
    const gIdx = parseInt(assign.groupId.replace('group-', ''), 10) - 1;
    const target = groupRecords[gIdx];
    if (!target) throw new AppError(409, ERROR_CODES.CONFLICT, 'groupId');
    const pos = (positionCounters.get(target.id) ?? 0) + 1;
    positionCounters.set(target.id, pos);
    const flags = flagsByPlayer.get(assign.playerId) ?? { pinned: false, preAssigned: false };
    await tx.insert(groupMemberships).values({
      id: randomUUID(),
      groupId: target.id,
      playerId: assign.playerId,
      position: pos,
      pinned: flags.pinned,
      preAssigned: flags.preAssigned,
    });
  }

  const membershipRecords = await tx
    .select({
      id: groupMemberships.id,
      groupId: groupMemberships.groupId,
      playerId: groupMemberships.playerId,
      position: groupMemberships.position,
      pinned: groupMemberships.pinned,
      preAssigned: groupMemberships.preAssigned,
    })
    .from(groupMemberships)
    .innerJoin(groups, eq(groupMemberships.groupId, groups.id))
    .where(eq(groups.divisionId, div.id));

  // RUL-005 AC2 / DIV-007 AC2: pins may force uneven or tiny groups; the draw still goes through with a warning code.
  const sizes = groupRecords.map((g) => membershipRecords.filter((m) => m.groupId === g.id).length);
  const unevenWarning =
    sizes.length > 0 && (Math.max(...sizes) - Math.min(...sizes) > 1 || (playerIds.length >= 3 && Math.min(...sizes) < 3))
      ? 'UNEVEN_GROUP_SIZES'
      : undefined;

  return {
    groups: groupRecords,
    memberships: membershipRecords,
    seed,
    playerCount: playerIds.length,
    unevenWarning,
  };
}

/** DIV-005 item 3: a division with fewer than this many active players may choose its small-division layout. */
export const SMALL_DIVISION_LIMIT = rules.SMALL_DIVISION_LIMIT;

/** DIV-005 item 3 (#1321): no division goes straight to its bracket any more. */
const STRAIGHT_TO_BRACKET_OFFERED = false;

/**
 * The group count a draw uses (DIV-005 item 3, #1321): under the limit the division always plays one group, whatever
 * its target size, group count or stored small-division choice; otherwise the stored group count (or the target size)
 * decides, as before.
 */
function effectiveGroupCount(div: Pick<Division, 'groupCount'>, playerCount: number): number | undefined {
  if (playerCount < SMALL_DIVISION_LIMIT) return 1;
  return div.groupCount ?? undefined;
}

/**
 * Going straight to the bracket is no longer offered (DIV-005 items 3 and 4 as changed by #1321): a stored
 * `straight_to_bracket` is ignored (the column stays, unused) and the division starts into one group. The old straight
 * start below is never reached; its removal is left to a follow-up so this change stays small.
 */
export async function goesStraightToBracket(
  tx: Db,
  div: Pick<Division, 'id' | 'smallDivisionChoice' | 'stage' | 'tournamentId'>,
): Promise<boolean> {
  if (!STRAIGHT_TO_BRACKET_OFFERED || div.smallDivisionChoice !== 'straight_to_bracket') return false;
  const [anyGroup] = await tx.select({ id: groups.id }).from(groups).where(eq(groups.divisionId, div.id)).limit(1);
  if (anyGroup) return false;
  // Before the start the choice counts only under the limit (DIV-005 item 3): a division that grew to 6 or more players
  // is drawn into groups as before, so a saved choice it can no longer change never blocks its start.
  if (div.stage === 'pool') {
    const active = (await getAdminPlayers(tx, { status: 'active' }, div.tournamentId)).filter((p) => p.divisionId === div.id).length;
    return active < SMALL_DIVISION_LIMIT;
  }
  return true;
}

/**
 * DIV-005 item 4 Default: a straight-to-bracket start needs at least 2 active players; otherwise 409 and nothing
 * changes. (From 6 on the choice no longer counts and the division is drawn into groups, see `goesStraightToBracket`.)
 */
async function assertStraightStartSize(tx: Db, div: Division): Promise<number> {
  const active = (await getAdminPlayers(tx, { status: 'active' }, div.tournamentId)).filter((p) => p.divisionId === div.id).length;
  if (active < 2 || active >= SMALL_DIVISION_LIMIT) throw new AppError(409, ERROR_CODES.INVALID_STATE, 'smallDivisionChoice');
  return active;
}

/** Loads a division for a group/pin change and refuses when its groups are locked (DIV-006 AC2). */
async function loadDivisionForPins(tx: Db, divisionId: string): Promise<Division> {
  await lockDivisionGroups(tx, divisionId);
  const [div] = await tx.select().from(divisions).where(eq(divisions.id, divisionId)).limit(1);
  if (!div) throw new AppError(404, ERROR_CODES.NOT_FOUND);
  const divGroups = await tx.select().from(groups).where(eq(groups.divisionId, divisionId));
  if (div.stage === 'group_stage' || div.stage === 'playoffs' || div.stage === 'completed' || divGroups.some((g) => g.locked)) {
    throw new AppError(409, ERROR_CODES.MATCH_LOCKED);
  }
  return div;
}

async function loadMembershipInDivision(tx: Db, divisionId: string, playerId: string) {
  const [row] = await tx
    .select({ membership: groupMemberships })
    .from(groupMemberships)
    .innerJoin(groups, eq(groupMemberships.groupId, groups.id))
    .where(and(eq(groups.divisionId, divisionId), eq(groupMemberships.playerId, playerId)))
    .limit(1);
  return row?.membership;
}

function toPlaced(m: typeof groupMemberships.$inferSelect): PlacedMembership {
  return { id: m.id, groupId: m.groupId, playerId: m.playerId, position: m.position, pinned: m.pinned, preAssigned: m.preAssigned };
}

export function createDivisionsService(): DivisionsService {
  return {
    async listDivisions(db, tournamentId) {
      const tid = tournamentId ?? (await currentTournamentId(db));
      return await db.select().from(divisions).where(eq(divisions.tournamentId, tid));
    },

    async createDefaultDivisions(db, tournamentIdInput, actorWho = 'admin@tournaments.sk') {
      const tournamentId = tournamentIdInput ?? (await currentTournamentId(db));
      return await db.transaction(async (tx) => {
        const existing = await tx.select().from(divisions).where(eq(divisions.tournamentId, tournamentId));
        if (existing.length > 0) {
          return existing;
        }

        // DIV-001 item 1 (#1317, owner's decision 2026-12-20): phase 1 starts with one division covering 0–18, any sex;
        // every other division is created on the timeline.
        const defaults = [
          { id: `${tournamentId}-kids`, name: 'Deti', minAge: 0, maxAge: 18, sexRule: 'any' as const },
        ];

        const createdDivisions: Division[] = [];
        for (const def of defaults) {
          const newDivision = {
            id: def.id,
            tournamentId,
            name: def.name,
            minAge: def.minAge,
            maxAge: def.maxAge,
            sexRule: def.sexRule,
            groupSize: 4,
            groupCount: null,
            qualifiersCount: 2,
            bracketMode: 'byes' as const,
            tieDecider: 'head_to_head' as const,
            bestOfOverrides: '{}',
            stage: 'pool' as const,
            phase: 1,
          };
          await tx.insert(divisions).values(newDivision);
          const [created] = await tx.select().from(divisions).where(eq(divisions.id, def.id)).limit(1);
          createdDivisions.push(created);

          await auditService.record(tx as unknown as Db, {
            who: actorWho,
            what: 'division.create',
            after: created as unknown as Record<string, unknown>,
          });
        }

        return createdDivisions;
      });
    },

    async createNextPhase(db, tournamentIdInput, actorWho = 'admin@tournaments.sk') {
      const tournamentId = tournamentIdInput ?? (await currentTournamentId(db));
      return await db.transaction(async (tx) => {
        const txDb = tx as unknown as Db;
        // The registration lock first (lock rule 1), so no new player reads the old latest phase while this moves the pool;
        // then every division lock: the phase takes every division in stage `pool` and its players (DIV-012 item 3).
        await lockRegistrations(txDb);
        await lockTournamentDivisions(txDb, tournamentId);
        const phase = (await latestPhase(txDb, tournamentId)) + 1;
        const divisionRows = await tx.select().from(divisions).where(eq(divisions.tournamentId, tournamentId));
        const poolIds = divisionRows.filter((d) => d.stage === 'pool').map((d) => d.id);
        const pool = new Set(poolIds);
        // b. every active player not in a started division; other players keep their phase (Default).
        const moving = (await getAdminPlayers(txDb, { status: 'active' }, tournamentId)).filter(
          (p) => p.divisionId === null || pool.has(p.divisionId)
        );
        if (moving.length === 0 && poolIds.length === 0) throw new AppError(409, ERROR_CODES.CONFLICT, 'phase');
        if (moving.length > 0) {
          await tx.update(players).set({ phase, updatedAt: new Date() }).where(inArray(players.id, moving.map((p) => p.id)));
        }
        // c. the divisions in stage `pool` move with their players; started ones stay in their phase.
        if (poolIds.length > 0) await tx.update(divisions).set({ phase }).where(inArray(divisions.id, poolIds));
        // d. no division moved: one division from 0 to the lower median age, any sex (0–18 without an age; Default).
        let createdDivisionId: string | null = null;
        if (poolIds.length === 0) {
          const ages = moving.map((p) => p.age).filter((a): a is number => a !== null).sort((a, b) => a - b);
          const maxAge = ages.length === 0 ? 18 : Math.min(120, ages[Math.floor((ages.length - 1) / 2)]);
          createdDivisionId = `${tournamentId}-phase-${phase}-${randomUUID().slice(0, 8)}`;
          await tx.insert(divisions).values({
            id: createdDivisionId,
            tournamentId,
            name: `Fáza ${phase}`,
            minAge: 0,
            maxAge,
            sexRule: 'any',
            stage: 'pool',
            phase,
          });
        }
        await auditService.record(txDb, {
          who: actorWho,
          what: 'division.next_phase',
          tournamentId,
          after: {
            tournamentId,
            phase,
            movedPlayerCount: moving.length,
            movedDivisionCount: poolIds.length,
            createdDivisionId,
          },
        });
        return { phase, movedPlayerCount: moving.length, movedDivisionCount: poolIds.length, createdDivisionId };
      });
    },

    async createDivision(db, input, actorWho = 'admin@tournaments.sk') {
      return await db.transaction(async (tx) => {
        const divisionId = input.id;
        const tournamentId = input.tournamentId || (await currentTournamentId(tx));

        // DIV-001 item 6: a new division in stage `pool` can take players, so every division lock is held first.
        const reassigns = (input.stage ?? 'pool') === 'pool';
        if (reassigns) await lockTournamentDivisions(tx as unknown as Db, tournamentId, [divisionId]);
        const [existing] = await tx.select().from(divisions).where(eq(divisions.id, divisionId)).limit(1);
        if (existing) {
          throw new AppError(409, ERROR_CODES.CONFLICT);
        }
        // DIV-003 History (#1317): a division created on a phase's timeline belongs to that phase; without one, the latest.
        const latest = await latestPhase(tx as unknown as Db, tournamentId);
        const phase = input.phase ?? latest;
        if (phase > latest) throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'phase');

        const newDivision = {
          id: divisionId,
          tournamentId,
          name: input.name,
          minAge: input.minAge ?? 0,
          maxAge: input.maxAge ?? 120,
          sexRule: input.sexRule ?? 'any',
          groupSize: input.groupSize ?? 4,
          groupCount: input.groupCount ?? null,
          qualifiersCount: input.qualifiersCount ?? 2,
          bracketMode: input.bracketMode ?? 'byes',
          tieDecider: input.tieDecider ?? 'head_to_head',
          bestOfOverrides: input.bestOfOverrides ?? '{}',
          stage: input.stage ?? 'pool',
          phase,
        };

        await tx.insert(divisions).values(newDivision);

        const [created] = await tx.select().from(divisions).where(eq(divisions.id, divisionId)).limit(1);

        await auditService.record(tx as unknown as Db, {
          who: actorWho,
          what: 'division.create',
          after: created as unknown as Record<string, unknown>,
        });
        if (reassigns) await reassignByAge(tx as unknown as Db, tournamentId, actorWho, phase);

        return created;
      });
    },

    async updateDivision(db, id, input, actorWho = 'admin@tournaments.sk') {
      return await db.transaction(async (tx) => {
        // The division lock comes before the read, as in the stage, delete, merge and split paths: two partial edits
        // cannot both check the old range, and an edit cannot slip in beside a start. A change of the age range or the
        // sex rule reassigns players (DIV-001 item 6), so it takes every division lock of the tournament, in order.
        const reassigns = input.minAge !== undefined || input.maxAge !== undefined || input.sexRule !== undefined;
        const [owner] = reassigns
          ? await tx.select({ tournamentId: divisions.tournamentId }).from(divisions).where(eq(divisions.id, id)).limit(1)
          : [];
        if (owner) await lockTournamentDivisions(tx as unknown as Db, owner.tournamentId, [id]);
        else await lockDivisionGroups(tx as unknown as Db, id);
        const [current] = await tx.select().from(divisions).where(eq(divisions.id, id)).limit(1);
        if (!current) {
          throw new AppError(404, ERROR_CODES.NOT_FOUND);
        }

        // DIV-003 AC1 (#794): a rename works in stage `pool` and `started` until the groups lock; every other
        // field (age range, sex rule, format, stage) is refused once the division has left `pool`.
        const renameOnly = Object.keys(input).every((key) => key === 'name' || input[key as keyof typeof input] === undefined);
        const groupRows = await tx.select().from(groups).where(eq(groups.divisionId, id));
        const locked =
          current.stage === 'group_stage' || current.stage === 'playoffs' || current.stage === 'completed' || groupRows.some((g) => g.locked);
        if (locked || (current.stage !== 'pool' && !(current.stage === 'started' && renameOnly))) {
          throw new AppError(409, ERROR_CODES.MATCH_LOCKED);
        }

        const nextMinAge = input.minAge !== undefined ? input.minAge : current.minAge;
        const nextMaxAge = input.maxAge !== undefined ? input.maxAge : current.maxAge;
        if (nextMinAge > nextMaxAge) {
          throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, input.minAge !== undefined ? 'minAge' : 'maxAge');
        }

        if (input.smallDivisionChoice !== undefined) {
          // DIV-005 item 3: the choice is offered only under the limit, and not from the group lock on.
          const activeRows = await tx
            .select({ id: players.id })
            .from(players)
            .where(and(eq(players.divisionId, id), eq(players.status, 'active')));
          if (activeRows.length >= SMALL_DIVISION_LIMIT) {
            throw new AppError(409, ERROR_CODES.INVALID_STATE, 'smallDivisionChoice');
          }
          const lockedGroups = await tx.select({ id: groups.id }).from(groups).where(and(eq(groups.divisionId, id), eq(groups.locked, true)));
          if (lockedGroups.length > 0) {
            throw new AppError(409, ERROR_CODES.MATCH_LOCKED);
          }
        }

        const updateData: Record<string, unknown> = {};
        if (input.name !== undefined) updateData.name = input.name;
        if (input.minAge !== undefined) updateData.minAge = input.minAge;
        if (input.maxAge !== undefined) updateData.maxAge = input.maxAge;
        if (input.sexRule !== undefined) updateData.sexRule = input.sexRule;
        if (input.groupSize !== undefined) updateData.groupSize = input.groupSize;
        if (input.groupCount !== undefined) updateData.groupCount = input.groupCount;
        if (input.qualifiersCount !== undefined) updateData.qualifiersCount = input.qualifiersCount;
        if (input.bracketMode !== undefined) updateData.bracketMode = input.bracketMode;
        if (input.tieDecider !== undefined) updateData.tieDecider = input.tieDecider;
        if (input.bestOfOverrides !== undefined) updateData.bestOfOverrides = input.bestOfOverrides;
        if (input.stage !== undefined) updateData.stage = input.stage;
        if (input.smallDivisionChoice !== undefined) updateData.smallDivisionChoice = input.smallDivisionChoice;

        await tx.update(divisions).set(updateData).where(eq(divisions.id, id));

        const [afterState] = await tx.select().from(divisions).where(eq(divisions.id, id)).limit(1);

        await auditService.record(tx as unknown as Db, {
          who: actorWho,
          what: 'division.update',
          before: current as unknown as Record<string, unknown>,
          after: afterState as unknown as Record<string, unknown>,
        });
        if (input.smallDivisionChoice !== undefined) {
          await auditService.record(tx as unknown as Db, {
            who: actorWho,
            what: 'division.small_choice',
            before: { smallDivisionChoice: current.smallDivisionChoice },
            after: { smallDivisionChoice: afterState.smallDivisionChoice },
          });
        }
        if (reassigns) await reassignByAge(tx as unknown as Db, afterState.tournamentId, actorWho, afterState.phase);

        return afterState;
      });
    },

    async mergeDivisions(db, input, actorWho = 'admin@tournaments.sk') {
      return await db.transaction(async (tx) => {
        // DIV-001 item 6: a merge reassigns players afterwards, so every division lock of the tournament is held.
        const [owner] = await tx.select({ tournamentId: divisions.tournamentId }).from(divisions).where(eq(divisions.id, input.targetDivisionId)).limit(1);
        if (owner) await lockTournamentDivisions(tx as unknown as Db, owner.tournamentId, [input.targetDivisionId, ...input.sourceDivisionIds]);
        else await lockDivisions(tx as unknown as Db, [input.targetDivisionId, ...input.sourceDivisionIds]);
        const uniqueSourceIds = Array.from(new Set(input.sourceDivisionIds));
        if (uniqueSourceIds.includes(input.targetDivisionId)) {
          throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'targetDivisionId');
        }

        const [targetDivision] = await tx.select().from(divisions).where(eq(divisions.id, input.targetDivisionId)).limit(1);
        if (!targetDivision) {
          throw new AppError(404, ERROR_CODES.NOT_FOUND);
        }
        if (targetDivision.stage !== 'pool') {
          throw new AppError(409, ERROR_CODES.MATCH_LOCKED);
        }

        const sourceDivisions = [];
        for (const srcId of uniqueSourceIds) {
          const [srcDiv] = await tx.select().from(divisions).where(eq(divisions.id, srcId)).limit(1);
          if (!srcDiv) {
            throw new AppError(404, ERROR_CODES.NOT_FOUND);
          }
          if (srcDiv.stage !== 'pool') {
            throw new AppError(409, ERROR_CODES.MATCH_LOCKED);
          }
          // DIV-012 item 4 (#1317): divisions merge only within one phase.
          if (srcDiv.phase !== targetDivision.phase) throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'phase');
          sourceDivisions.push(srcDiv);
        }

        // Find all players in source divisions
        const allPlayers = await getAdminPlayers(tx as unknown as Db, {}, targetDivision.tournamentId);
        const sourcePlayerIds = allPlayers
          .filter((p) => p.divisionId && uniqueSourceIds.includes(p.divisionId))
          .map((p) => p.id);

        if (sourcePlayerIds.length > 0) {
          await updatePlayersDivision(tx as unknown as Db, sourcePlayerIds, input.targetDivisionId);
        }

        // Delete source divisions
        for (const srcDiv of sourceDivisions) {
          await tx.delete(divisions).where(eq(divisions.id, srcDiv.id));
        }

        const [updatedTarget] = await tx.select().from(divisions).where(eq(divisions.id, input.targetDivisionId)).limit(1);

        await auditService.record(tx as unknown as Db, {
          who: actorWho,
          what: 'division.merge',
          before: { sourceDivisionIds: uniqueSourceIds, targetDivisionId: input.targetDivisionId },
          after: updatedTarget as unknown as Record<string, unknown>,
        });
        await reassignByAge(tx as unknown as Db, targetDivision.tournamentId, actorWho, targetDivision.phase);

        return updatedTarget;
      });
    },

    async splitDivision(db, input, actorWho = 'admin@tournaments.sk') {
      return await db.transaction(async (tx) => {
        // DIV-001 item 6: a split reassigns players afterwards, so every division lock of the tournament is held.
        const [owner] = await tx.select({ tournamentId: divisions.tournamentId }).from(divisions).where(eq(divisions.id, input.sourceDivisionId)).limit(1);
        if (owner) await lockTournamentDivisions(tx as unknown as Db, owner.tournamentId, [input.sourceDivisionId, input.newDivision.id]);
        else await lockDivisions(tx as unknown as Db, [input.sourceDivisionId, input.newDivision.id]);
        const [sourceDivision] = await tx.select().from(divisions).where(eq(divisions.id, input.sourceDivisionId)).limit(1);
        if (!sourceDivision) {
          throw new AppError(404, ERROR_CODES.NOT_FOUND);
        }
        if (sourceDivision.stage !== 'pool') {
          throw new AppError(409, ERROR_CODES.MATCH_LOCKED);
        }

        // Verify players belong to sourceDivisionId
        const allPlayers = await getAdminPlayers(tx as unknown as Db, {}, sourceDivision.tournamentId);
        const playerMap = new Map(allPlayers.map((p) => [p.id, p]));
        for (const pid of input.playerIds) {
          const p = playerMap.get(pid);
          if (!p || p.divisionId !== input.sourceDivisionId) {
            throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'playerIds');
          }
        }

        const newDivId = input.newDivision.id;
        const [existingNew] = await tx.select().from(divisions).where(eq(divisions.id, newDivId)).limit(1);
        if (existingNew) {
          throw new AppError(409, ERROR_CODES.CONFLICT);
        }

        const newDivisionData = {
          id: newDivId,
          tournamentId: input.newDivision.tournamentId || sourceDivision.tournamentId,
          name: input.newDivision.name,
          minAge: input.newDivision.minAge ?? sourceDivision.minAge,
          maxAge: input.newDivision.maxAge ?? sourceDivision.maxAge,
          sexRule: input.newDivision.sexRule ?? sourceDivision.sexRule,
          groupSize: input.newDivision.groupSize ?? sourceDivision.groupSize,
          groupCount: input.newDivision.groupCount ?? null,
          qualifiersCount: input.newDivision.qualifiersCount ?? sourceDivision.qualifiersCount,
          bracketMode: input.newDivision.bracketMode ?? sourceDivision.bracketMode,
          tieDecider: input.newDivision.tieDecider ?? sourceDivision.tieDecider,
          bestOfOverrides: input.newDivision.bestOfOverrides ?? sourceDivision.bestOfOverrides,
          stage: 'pool' as const,
          phase: sourceDivision.phase, // DIV-012 item 4: a split stays in its phase
        };

        await tx.insert(divisions).values(newDivisionData);
        const [createdNew] = await tx.select().from(divisions).where(eq(divisions.id, newDivId)).limit(1);

        // DIV-003 AC1: the moved players leave the groups of the source division in the same transaction, pinned and
        // pre-assigned places too (the new division has no groups yet). Same rule as the pre-lock move in movePlayersDivision.
        let removedMemberships = 0;
        if (input.playerIds.length > 0) {
          const removed = await tx
            .delete(groupMemberships)
            .where(
              and(
                inArray(groupMemberships.playerId, input.playerIds),
                sql`${groupMemberships.groupId} IN (SELECT id FROM groups WHERE division_id = ${input.sourceDivisionId})`
              )
            )
            .returning({ id: groupMemberships.id });
          removedMemberships = removed.length;
          // A split chosen by hand marks the players manual (DIV-002 item 3); a timeline split by age keeps each one's flag.
          await updatePlayersDivision(tx as unknown as Db, input.playerIds, newDivId, { manual: input.byAge ? undefined : true });
        }

        await auditService.record(tx as unknown as Db, {
          who: actorWho,
          what: 'division.split',
          before: sourceDivision as unknown as Record<string, unknown>,
          after: {
            ...(createdNew as unknown as Record<string, unknown>),
            movedPlayerIds: input.playerIds,
            removedGroupMemberships: removedMemberships,
          },
        });
        await reassignByAge(tx as unknown as Db, sourceDivision.tournamentId, actorWho, sourceDivision.phase);

        return createdNew;
      });
    },
    async deleteDivision(db, id, actorWho = 'admin@tournaments.sk') {
      await db.transaction(async (tx) => {
        await lockDivisionGroups(tx as unknown as Db, id);
        const [current] = await tx.select().from(divisions).where(eq(divisions.id, id)).limit(1);
        if (!current) {
          throw new AppError(404, ERROR_CODES.NOT_FOUND);
        }

        // DIV-003: Cannot delete division if groups are locked or stage is not pool
        if (current.stage !== 'pool') {
          throw new AppError(409, ERROR_CODES.MATCH_LOCKED);
        }
        // DIV-003 Default (#1115): only an empty division is deleted. Players keep their division id (no foreign key),
        // so a division with players, withdrawn ones included, is merged into another instead.
        const [held] = await tx.select({ id: players.id }).from(players).where(eq(players.divisionId, id)).limit(1);
        if (held) {
          throw new AppError(409, ERROR_CODES.CONFLICT, 'players');
        }

        await tx.delete(divisions).where(eq(divisions.id, id));

        await auditService.record(tx as unknown as Db, {
          who: actorWho,
          what: 'division.delete',
          before: current as unknown as Record<string, unknown>,
        });
      });
    },
    async removePlayerFromUnlockedGroup(db, playerId) {
      return await db.transaction(async (tx) => {
        const owning = await tx
          .select({ divisionId: groups.divisionId })
          .from(groupMemberships)
          .innerJoin(groups, eq(groupMemberships.groupId, groups.id))
          .where(eq(groupMemberships.playerId, playerId));
        // A player without a place is locked by his own division too, so a draw running now cannot place him afterwards.
        const [own] = await tx.select({ divisionId: players.divisionId }).from(players).where(eq(players.id, playerId)).limit(1);
        await lockDivisions(tx as unknown as Db, [own?.divisionId, ...owning.map((r) => r.divisionId)]);
        // Find player's group membership and corresponding group and division
        const memberships = await tx
          .select({
            membershipId: groupMemberships.id,
            groupId: groups.id,
            groupLocked: groups.locked,
            divisionId: divisions.id,
            divisionStage: divisions.stage,
          })
          .from(groupMemberships)
          .innerJoin(groups, eq(groupMemberships.groupId, groups.id))
          .innerJoin(divisions, eq(groups.divisionId, divisions.id))
          .where(eq(groupMemberships.playerId, playerId));

        if (memberships.length === 0) {
          return { unlocked: true };
        }

        const membership = memberships[0];

        // Delete group membership row while the groups are not locked (stage pool or started, DIV-009 AC1)
        if ((membership.divisionStage === 'pool' || membership.divisionStage === 'started') && !membership.groupLocked) {
          await tx.delete(groupMemberships).where(eq(groupMemberships.id, membership.membershipId));
          return { unlocked: true };
        }

        return { unlocked: false };
      });
    },

    async getDivisionSuggestion(db, tournamentIdInput, options = {}) {
      const tournamentId = tournamentIdInput ?? (await currentTournamentId(db));
      // DIV-002 is retired (#1317); until its card goes, the suggestion stays within the latest phase (DIV-012 item 4).
      const { result } = await computeDivisionSuggestion(db, tournamentId, { ...options, phase: await latestPhase(db, tournamentId) });

      const assignments: Array<{ playerId: string; divisionId: string }> = [];
      for (const [playerId, divisionId] of result.assignments.entries()) {
        assignments.push({ playerId, divisionId });
      }

      const counts: Array<{ divisionId: string; count: number }> = [];
      for (const [divisionId, count] of result.counts.entries()) {
        counts.push({ divisionId, count });
      }

      return {
        assignments,
        counts,
        unplaced: [...result.unplaced],
        flagged: [...result.flagged],
        // DIV-002 AC5: players who fit more than one division, flagged so the admin can change them.
        fitsTwo: [...result.fitsTwo],
      };
    },

    async acceptDivisionSplit(db, input, actorWho = 'admin@tournaments.sk') {
      const tournamentId = input.tournamentId || (await currentTournamentId(db));

      return await db.transaction(async (tx) => {
        const txDb = tx as unknown as Db;
        const tournamentDivisions = await tx.select({ id: divisions.id }).from(divisions).where(eq(divisions.tournamentId, tournamentId));
        await lockDivisions(txDb, tournamentDivisions.map((d) => d.id));
        const {
          divisionById,
          openDivisionIds,
          allPlayers,
          result: suggestionResult,
        } = await computeDivisionSuggestion(txDb, tournamentId, {
          includeAssigned: input.includeAssigned,
          phase: await latestPhase(txDb, tournamentId), // DIV-012 item 4 (#1317): within the latest phase only
        });

        const playerById = new Map(allPlayers.map((p) => [p.id, p]));

        // Validate explicit assignments if provided
        if (input.assignments !== undefined) {
          const seenPlayerIds = new Set<string>();
          for (const item of input.assignments) {
            if (seenPlayerIds.has(item.playerId)) {
              throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'assignments');
            }
            seenPlayerIds.add(item.playerId);

            const player = playerById.get(item.playerId);
            if (!player) {
              throw new AppError(404, ERROR_CODES.NOT_FOUND, 'assignments');
            }
            if (player.status !== 'active') {
              throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'assignments');
            }
            if (item.divisionId !== null && !divisionById.has(item.divisionId)) {
              throw new AppError(404, ERROR_CODES.NOT_FOUND, 'assignments');
            }
          }
        }

        const targetItems =
          input.assignments !== undefined
            ? input.assignments
            : Array.from(suggestionResult.assignments.entries()).map(([playerId, divisionId]) => ({
                playerId,
                divisionId: divisionId as string | null,
                manual: false,
              }));

        const applied: Array<{ playerId: string; divisionId: string | null; manual: boolean }> = [];
        const skippedManual: string[] = [];
        const autoIdsByDiv = new Map<string | null, string[]>();
        const manualIdsByDiv = new Map<string, string[]>();

        for (const item of targetItems) {
          const player = playerById.get(item.playerId)!;

          // DIV-002 AC2, REG-006 AC3: a target that is not open (started, grouped or drawn) is refused whatever `manual`
          // says. Nothing is written before the loop ends, so a refusal stores nothing (the transaction is rolled back).
          if (item.divisionId !== null && !openDivisionIds.has(item.divisionId)) {
            throw new AppError(409, ERROR_CODES.MATCH_LOCKED, 'assignments');
          }

          // DIV-002 AC3: A manual move is never overwritten by a later suggestion
          if (player.divisionManual) {
            skippedManual.push(item.playerId);
            continue;
          }

          // Never overwrite players already placed in a started or grouped division
          if (player.divisionId !== null && !openDivisionIds.has(player.divisionId)) {
            continue;
          }

          const suggestedDivId = suggestionResult.assignments.get(item.playerId);
          // An explicit `manual` is honoured (a second admin accepting the same rows sends false and stays automatic);
          // the comparison with the suggestion is only the fallback for an item without the flag.
          let isManual: boolean;
          if (item.divisionId === null) {
            isManual = false;
          } else if (item.manual === true || item.manual === false) {
            isManual = item.manual;
          } else {
            isManual = suggestedDivId !== item.divisionId;
          }

          if (isManual && item.divisionId !== null) {
            const list = manualIdsByDiv.get(item.divisionId) ?? [];
            list.push(item.playerId);
            manualIdsByDiv.set(item.divisionId, list);
          } else {
            const list = autoIdsByDiv.get(item.divisionId) ?? [];
            list.push(item.playerId);
            autoIdsByDiv.set(item.divisionId, list);
          }

          applied.push({
            playerId: item.playerId,
            divisionId: item.divisionId,
            manual: isManual,
          });
        }

        for (const [divId, pIds] of autoIdsByDiv.entries()) {
          await updatePlayersDivision(txDb, pIds, divId, { manual: false });
        }
        for (const [divId, pIds] of manualIdsByDiv.entries()) {
          await updatePlayersDivision(txDb, pIds, divId, { manual: true });
        }

        const manualCount = applied.filter((a) => a.manual).length;

        await auditService.record(txDb, {
          who: actorWho,
          what: 'division.accept_split',
          after: {
            tournamentId,
            assignedCount: applied.length,
            manualCount,
            skippedManualCount: skippedManual.length,
            assignments: applied,
          },
        });

        return {
          assignedCount: applied.length,
          manualCount,
          skippedManual,
          assignments: applied,
        };
      });
    },

    async updateDivisionStage(db, id, input, actorWho = 'admin@tournaments.sk') {
      return await db.transaction(async (tx) => {
        // DIV-004 item 3 (#1317): a start takes players from the other pool divisions of its phase, so only a start (stage
        // `pool` before the lock) holds every division lock of the tournament, sorted. Every other move keeps the one division
        // lock: `confirmBracket` and `completeDivision` call this while they hold it, and must not ask for lower ids after it.
        // A stage only moves forward, so a division read past `pool` here never starts in this call.
        const [owner] = await tx.select({ tournamentId: divisions.tournamentId, stage: divisions.stage }).from(divisions).where(eq(divisions.id, id)).limit(1);
        if (owner?.stage === 'pool') await lockTournamentDivisions(tx as unknown as Db, owner.tournamentId, [id]);
        else await lockDivisionGroups(tx as unknown as Db, id);
        const [current] = await tx.select().from(divisions).where(eq(divisions.id, id)).limit(1);
        if (!current) {
          throw new AppError(404, ERROR_CODES.NOT_FOUND);
        }

        const validStages = ['pool', 'started', 'group_stage', 'playoffs', 'completed'] as const;
        const currentIndex = validStages.indexOf(current.stage as typeof validStages[number]);
        const targetIndex = validStages.indexOf(input.stage);

        if (targetIndex === -1) {
          throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'stage');
        }

        // DIV-004 AC1: moves forward only by an explicit admin action (cannot move backward)
        if (targetIndex < currentIndex) {
          throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'stage');
        }

        // The groups lock only through the lock endpoint (DIV-008); group_stage and later need locked groups.
        // DIV-005 item 4 (#893): a division straight to its bracket has no groups; it moves on to its playoffs (BRK-001
        // item 3, through `confirmBracket`) without a group stage.
        const straight = await goesStraightToBracket(tx as unknown as Db, current);
        if (straight && input.stage === 'group_stage') throw new AppError(409, ERROR_CODES.INVALID_STATE, 'stage');
        // Its playoffs begin only with its bracket: confirming creates the matches and then moves the stage (BRK-001
        // item 3); the stage route alone never skips the bracket.
        if (straight && input.stage === 'playoffs' && current.stage !== 'playoffs') {
          const [bracketMatch] = await tx
            .select({ id: matches.id })
            .from(matches)
            .where(and(eq(matches.divisionId, id), eq(matches.stage, 'playoff')))
            .limit(1);
          if (!bracketMatch) throw new AppError(409, ERROR_CODES.INVALID_STATE, 'stage');
        }
        if (!straight && targetIndex >= validStages.indexOf('group_stage') && targetIndex > currentIndex) {
          const stageGroups = await tx.select().from(groups).where(eq(groups.divisionId, id));
          if (stageGroups.length === 0 || stageGroups.some((g) => !g.locked)) {
            throw new AppError(409, ERROR_CODES.INVALID_STATE, 'stage');
          }
        }

        // BRK-006 item 1 (#936): `completed` only once the final placings are fixed. The playoffs module reads its own
        // bracket; `completeDivision` fixes the placings before it calls this, so its check passes.
        // Loaded on use: the playoffs service imports this module, so a static import would close a cycle at load time.
        // BRK-001 item 4 (#1321): a division whose groups hold fewer than 6 players has no bracket and never enters it.
        if (input.stage === 'playoffs' && current.stage !== 'playoffs') {
          const { skipsBracketDivision } = await import('../playoffs/service.js');
          if (await skipsBracketDivision(tx as unknown as Db, id)) throw new AppError(409, ERROR_CODES.INVALID_STATE, 'stage');
        }
        if (input.stage === 'completed' && current.stage !== 'completed') {
          const { placingsFixed } = await import('../playoffs/service.js');
          if (!(await placingsFixed(tx as unknown as Db, id))) throw new AppError(409, ERROR_CODES.INVALID_STATE, 'placings');
        }

        const isStarting = current.stage === 'pool' && input.stage !== 'pool';
        const now = isStarting ? new Date() : current.startTime;

        const taken = isStarting ? await takeStartSet(tx as unknown as Db, current) : undefined;
        if (isStarting) {
          const playersList = await getAdminPlayers(tx as unknown as Db, { status: 'active' }, current.tournamentId);
          const divisionPlayers = playersList.filter((p) => p.divisionId === id);
          if (!straight && current.smallDivisionChoice === 'straight_to_bracket') {
            // DIV-005 item 3: the choice no longer applies (6 or more players): cleared, the groups are drawn as before.
            await tx.update(divisions).set({ smallDivisionChoice: null }).where(eq(divisions.id, id));
          }
          if (straight) {
            await assertStraightStartSize(tx as unknown as Db, current);
          } else if (divisionPlayers.length > 0) {
            // Keep every existing place; only players without one are drawn in.
            await generateDivisionGroupsAndDraw(tx as unknown as Db, current, {}, ((await isDivisionDrawn(tx as unknown as Db, current)) || (await everyoneHasPlace(tx as unknown as Db, current.id))) ? 'keep-and-fill' : 'redraw');
          }
        }

        const updateData: Record<string, unknown> = {
          stage: input.stage,
        };
        if (isStarting && !current.startTime) {
          updateData.startTime = now;
        }

        await tx.update(divisions).set(updateData).where(eq(divisions.id, id));

        const [afterState] = await tx.select().from(divisions).where(eq(divisions.id, id)).limit(1);

        await auditService.record(tx as unknown as Db, {
          who: actorWho,
          what: 'division.update_stage',
          before: current as unknown as Record<string, unknown>,
          after: { ...(afterState as unknown as Record<string, unknown>), ...(taken ?? {}) },
        });

        // DIV-004 AC2: confirmation / listing what will be locked
        const lockedSummary = {
          groupsLocked: input.stage !== 'pool' && input.stage !== 'started',
          registrationClosed: false, // DIV-004 item 3 (#1317): a stage move never closes registration
          startTimeRecorded: isStarting,
        };

        return {
          division: afterState,
          lockedSummary,
        };
      });
    },

    async startDivision(db, divisionId, input = {}, actorWho = 'admin@tournaments.sk') {
      return await db.transaction(async (tx) => {
        // DIV-004 item 3 (#1317): the start takes players from the other pool divisions of its phase, so it holds every
        // division lock of the tournament (sorted, as the merge and split do) before it reads.
        const [owner] = await tx.select({ tournamentId: divisions.tournamentId }).from(divisions).where(eq(divisions.id, divisionId)).limit(1);
        if (owner) await lockTournamentDivisions(tx as unknown as Db, owner.tournamentId, [divisionId]);
        else await lockDivisionGroups(tx as unknown as Db, divisionId);
        const [current] = await tx.select().from(divisions).where(eq(divisions.id, divisionId)).limit(1);
        if (!current) {
          throw new AppError(404, ERROR_CODES.NOT_FOUND);
        }

        if (current.stage !== 'pool') {
          throw new AppError(409, ERROR_CODES.MATCH_LOCKED);
        }
        // DIV-004 item 3 (#1317): the division first stores the players it counts (DIV-001 item 7); registration stays open.
        const taken = await takeStartSet(tx as unknown as Db, current);

        // DIV-005 item 4 (#893): straight to the bracket: no groups and no group matches. The division starts and its
        // bracket preview opens (BRK-004 item 4); the draw is the admin's next step there.
        if (await goesStraightToBracket(tx as unknown as Db, current)) {
          const playerCount = await assertStraightStartSize(tx as unknown as Db, current);
          const startTime = current.startTime ?? new Date();
          await tx.update(divisions).set({ stage: 'started', startTime }).where(eq(divisions.id, divisionId));
          const [afterState] = await tx.select().from(divisions).where(eq(divisions.id, divisionId)).limit(1);
          await auditService.record(tx as unknown as Db, {
            who: actorWho,
            what: 'division.start',
            before: current as unknown as Record<string, unknown>,
            after: { ...(afterState as unknown as Record<string, unknown>), groupCount: 0, playerCount, straightToBracket: true, ...taken },
          });
          return {
            division: afterState,
            groups: [],
            memberships: [],
            lockedSummary: { groupsLocked: false, registrationClosed: false, startTimeRecorded: true },
          };
        }

        // A drawn division keeps every group and place and only gets its unplaced players spread in;
        // an undrawn one (only placed or pinned players) gets the normal draw, which keeps those.
        // With seeds picked (DIV-011) the start runs the seeded draw: pinned, pre-assigned and
        // pinned-group places stay, everyone else is drawn again around the seeds.
        const seedPlayerIds = input.seedPlayerIds ?? [];
        const keepAndFill =
          seedPlayerIds.length === 0 &&
          ((await isDivisionDrawn(tx as unknown as Db, current)) || (await everyoneHasPlace(tx as unknown as Db, current.id)));
        const drawResult = await generateDivisionGroupsAndDraw(
          tx as unknown as Db,
          current,
          input,
          keepAndFill ? 'keep-and-fill' : 'redraw'
        );

        const startTime = current.startTime ?? new Date();
        // DIV-005 item 3: a saved straight choice that no longer applies (6 or more players) is cleared at the start, so
        // the division's screens follow its groups. The start's audit entry holds the choice before and after.
        await tx
          .update(divisions)
          .set({ stage: 'started', startTime, ...(current.smallDivisionChoice === 'straight_to_bracket' ? { smallDivisionChoice: null } : {}) })
          .where(eq(divisions.id, divisionId));

        const [afterState] = await tx.select().from(divisions).where(eq(divisions.id, divisionId)).limit(1);

        await auditService.record(tx as unknown as Db, {
          who: actorWho,
          what: 'division.start',
          before: current as unknown as Record<string, unknown>,
          after: {
            ...(afterState as unknown as Record<string, unknown>),
            groupCount: drawResult.groups.length,
            playerCount: drawResult.playerCount,
            ...taken,
            // DIV-011 AC5: the seed order is not stored on the division; it is kept here only.
            ...(seedPlayerIds.length > 0 ? { seedPlayerIds: [...seedPlayerIds], seed: drawResult.seed } : {}),
          },
        });

        return {
          division: afterState,
          groups: drawResult.groups,
          memberships: drawResult.memberships,
          unevenWarning: drawResult.unevenWarning,
          lockedSummary: {
            groupsLocked: false,
            registrationClosed: false, // DIV-004 item 3 (#1317): starting never closes registration
            startTimeRecorded: true,
          },
        };
      });
    },
    async listGroupsWithMembers(db, divisionId: string) {
      return listDivisionGroupsWithMembers(db, divisionId);
    },
    async getDivisionGroupSizes(db, divisionId: string) {
      const [div] = await db.select().from(divisions).where(eq(divisions.id, divisionId)).limit(1);
      if (!div) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND);
      }

      // DIV-004 item 3 (#1317): before the start, the confirmation shows the real count the start takes (DIV-001 item 7).
      const playerCount =
        div.stage === 'pool'
          ? (await startSet(db, div)).playerIds.length
          : (await getAdminPlayers(db, { status: 'active' }, div.tournamentId)).filter((p) => p.divisionId === divisionId).length;

      const groupSizesResult = rules.groupSizes(playerCount, {
        targetSize: div.groupSize,
        groupCount: effectiveGroupCount(div, playerCount),
      });

      const smallDivisionOptions = rules.getSmallDivisionOptions(playerCount);

      return {
        playerCount,
        groupSizes: groupSizesResult,
        smallDivisionOptions,
        smallDivisionChoice: div.smallDivisionChoice,
      };
    },
    async runDivisionDraw(db, divisionId, input = {}, actorWho = 'admin@tournaments.sk') {
      return await db.transaction(async (tx) => {
        await lockDivisionGroups(tx as unknown as Db, divisionId);
        const [div] = await tx.select().from(divisions).where(eq(divisions.id, divisionId)).limit(1);
        if (!div) {
          throw new AppError(404, ERROR_CODES.NOT_FOUND);
        }

        // Seeds are picked only at the start (DIV-011 AC1); a re-shuffle takes just the random seed.
        const drawResult = await generateDivisionGroupsAndDraw(tx as unknown as Db, div, { seed: input.seed });

        // Record audit entry
        await auditService.record(tx as unknown as Db, {
          who: actorWho,
          what: 'division.draw',
          after: {
            divisionId,
            seed: drawResult.seed,
            groupCount: drawResult.groups.length,
            playerCount: drawResult.playerCount,
          },
        });

        return {
          groups: drawResult.groups,
          memberships: drawResult.memberships,
          unevenWarning: drawResult.unevenWarning,
        };
      });
    },

    async movePlayersDivision(db, input, actorWho = 'admin@tournaments.sk') {
      const pIds = input.playerIds ?? (input.playerId ? [input.playerId] : []);
      if (pIds.length === 0) {
        return { movedCount: 0 };
      }

      return await db.transaction(async (tx) => {
        const involved = await tx.select({ divisionId: players.divisionId }).from(players).where(inArray(players.id, pIds));
        await lockDivisions(tx as unknown as Db, [input.targetDivisionId, ...involved.map((r) => r.divisionId)]);

        // 1. Verify target division exists
        const [targetDiv] = await tx.select().from(divisions).where(eq(divisions.id, input.targetDivisionId)).limit(1);
        if (!targetDiv) {
          throw new AppError(404, ERROR_CODES.NOT_FOUND, 'targetDivisionId');
        }
        // The queue lock comes before the player rows (the one lock order, see withdrawPlayer in registration/service.ts):
        // a move that relocates a player takes it later anyway, and a withdrawal holding it waits for the rows.
        await lockTableQueues(tx as unknown as DbTransaction, targetDiv.tournamentId);

        // 2. Fetch players, under lock (DIV-009: a withdrawal of the same player is ordered against this move)
        const playerRecords = await tx.select().from(players).where(inArray(players.id, pIds)).orderBy(players.id).for('update');
        if (playerRecords.length !== pIds.length) {
          throw new AppError(404, ERROR_CODES.NOT_FOUND, 'playerIds');
        }

        // A player who has not played can still move when the source or the target division is locked
        // (DIV-003 AC2): into a locked division a target group is required. Everybody is moved first;
        // then the queues are closed up, refilled and announced once (DIV-008 AC3). Each player gets his
        // own audit entry.
        const relocated = new Set<string>();
        for (const player of playerRecords) {
          if (await needsRelocation(tx, player.divisionId, input.targetDivisionId)) relocated.add(player.id);
        }
        // A withdrawn player is not moved (DIV-009 AC2): refused, nothing changes. A player in a locked division gets the
        // relocation's own answer (400 playerId, as before); any other is refused as a state (409).
        const withdrawn = playerRecords.filter((p) => p.status === 'withdrawn');
        if (input.targetGroupId === undefined && withdrawn.length > 0) {
          if (withdrawn.some((p) => relocated.has(p.id))) throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'playerId');
          throw new AppError(409, ERROR_CODES.INVALID_STATE, 'playerIds');
        }
        // Neither division is locked for these players, so a target group has no meaning: refuse instead of ignoring it.
        if (input.targetGroupId !== undefined && playerRecords.some((p) => !relocated.has(p.id))) {
          throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'targetGroupId');
        }
        const relocation = await relocatePlayersAfterLock(
          tx,
          playerRecords
            .filter((p) => relocated.has(p.id))
            .map((p) => ({ playerId: p.id, targetDivisionId: input.targetDivisionId, targetGroupId: input.targetGroupId })),
          actorWho
        );

        // Before the lock: update players division and remove them from the previous division's groups.
        const plain = playerRecords.filter((p) => !relocated.has(p.id));
        for (const player of plain) {
          const oldDivisionId = player.divisionId;
          if (oldDivisionId && oldDivisionId !== input.targetDivisionId) {
            await tx.delete(groupMemberships).where(
              sql`${groupMemberships.playerId} = ${player.id} AND ${groupMemberships.groupId} IN (SELECT id FROM groups WHERE division_id = ${oldDivisionId})`
            );
          }

          const updatedRows = await tx.update(players).set({
            divisionId: input.targetDivisionId,
            divisionManual: true,
            phase: targetDiv.phase, // DIV-012 Default (#1317): a hand move takes the division's phase
            updatedAt: new Date(),
          }).where(eq(players.id, player.id)).returning({ id: players.id });
          if (updatedRows.length !== 1) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'playerIds');
        }

        if (plain.length > 0) {
          await auditService.record(tx as unknown as Db, {
            who: actorWho,
            what: plain.length > 1 ? 'division.bulk_move_players' : 'division.move_player',
            playerId: plain.length === 1 ? plain[0].id : undefined,
            after: {
              playerIds: plain.map((p) => p.id),
              targetDivisionId: input.targetDivisionId,
              movedCount: plain.length,
            },
          });
        }

        return { movedCount: pIds.length, unevenWarning: relocation.unevenWarning };
      });
    },

    async swapPlayers(db, input, actorWho = 'admin@tournaments.sk') {
      return await db.transaction(async (tx) => {
        const owning = await tx
          .select({ divisionId: groups.divisionId })
          .from(groupMemberships)
          .innerJoin(groups, eq(groupMemberships.groupId, groups.id))
          .where(inArray(groupMemberships.playerId, [input.player1Id, input.player2Id]));
        await lockDivisions(tx as unknown as Db, owning.map((r) => r.divisionId));
        // Find memberships for player1 and player2
        const [mem1] = await tx
          .select({
            id: groupMemberships.id,
            groupId: groupMemberships.groupId,
            playerId: groupMemberships.playerId,
            position: groupMemberships.position,
            groupLocked: groups.locked,
            divisionId: groups.divisionId,
          })
          .from(groupMemberships)
          .innerJoin(groups, eq(groupMemberships.groupId, groups.id))
          .where(eq(groupMemberships.playerId, input.player1Id))
          .limit(1);

        const [mem2] = await tx
          .select({
            id: groupMemberships.id,
            groupId: groupMemberships.groupId,
            playerId: groupMemberships.playerId,
            position: groupMemberships.position,
            groupLocked: groups.locked,
            divisionId: groups.divisionId,
          })
          .from(groupMemberships)
          .innerJoin(groups, eq(groupMemberships.groupId, groups.id))
          .where(eq(groupMemberships.playerId, input.player2Id))
          .limit(1);

        if (!mem1 || !mem2) {
          throw new AppError(404, ERROR_CODES.NOT_FOUND);
        }

        if (mem1.divisionId !== mem2.divisionId) {
          throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'player2Id');
        }

        if (mem1.groupLocked || mem2.groupLocked) {
          throw new AppError(409, ERROR_CODES.MATCH_LOCKED);
        }

        // Swap their groupIds and positions
        const swapped1 = await tx.update(groupMemberships).set({ groupId: mem2.groupId, position: mem2.position }).where(eq(groupMemberships.id, mem1.id)).returning({ id: groupMemberships.id });
        const swapped2 = await tx.update(groupMemberships).set({ groupId: mem1.groupId, position: mem1.position }).where(eq(groupMemberships.id, mem2.id)).returning({ id: groupMemberships.id });
        if (swapped1.length !== 1 || swapped2.length !== 1) throw new AppError(404, ERROR_CODES.NOT_FOUND);

        // DIV-007 AC4: Check for uneven group sizes and return warning code if any group size differs by > 1
        const divisionId = mem1.divisionId;
        const groupMembersList = await tx
          .select({ groupId: groupMemberships.groupId })
          .from(groupMemberships)
          .innerJoin(groups, eq(groupMemberships.groupId, groups.id))
          .where(eq(groups.divisionId, divisionId));

        const countsByGroup = new Map<string, number>();
        for (const gm of groupMembersList) {
          countsByGroup.set(gm.groupId, (countsByGroup.get(gm.groupId) || 0) + 1);
        }
        const sizes = Array.from(countsByGroup.values());
        const minSize = sizes.length > 0 ? Math.min(...sizes) : 0;
        const maxSize = sizes.length > 0 ? Math.max(...sizes) : 0;
        let unevenWarning: string | undefined;
        if (maxSize - minSize > 1) {
          unevenWarning = 'UNEVEN_GROUP_SIZES';
        }

        await auditService.record(tx as unknown as Db, {
          who: actorWho,
          what: 'division.swap_players',
          before: { player1Id: input.player1Id, player2Id: input.player2Id, group1Id: mem1.groupId, group2Id: mem2.groupId },
          after: { player1Id: input.player1Id, player2Id: input.player2Id, group1Id: mem2.groupId, group2Id: mem1.groupId },
        });

        return { success: true as const, unevenWarning };
      });
    },

    async movePlayer(db, input, actorWho = 'admin@tournaments.sk') {
      return await db.transaction(async (tx) => {
        const owning = await tx
          .select({ divisionId: groups.divisionId })
          .from(groupMemberships)
          .innerJoin(groups, eq(groupMemberships.groupId, groups.id))
          .where(eq(groupMemberships.playerId, input.playerId));
        const [targetOwning] = await tx.select({ divisionId: groups.divisionId }).from(groups).where(eq(groups.id, input.targetGroupId)).limit(1);
        await lockDivisions(tx as unknown as Db, [...owning.map((r) => r.divisionId), targetOwning?.divisionId]);
        const [mem] = await tx
          .select({
            id: groupMemberships.id,
            groupId: groupMemberships.groupId,
            playerId: groupMemberships.playerId,
            position: groupMemberships.position,
            groupLocked: groups.locked,
            divisionId: groups.divisionId,
          })
          .from(groupMemberships)
          .innerJoin(groups, eq(groupMemberships.groupId, groups.id))
          .where(eq(groupMemberships.playerId, input.playerId))
          .limit(1);

        if (!mem) {
          throw new AppError(404, ERROR_CODES.NOT_FOUND);
        }

        const [targetGroup] = await tx
          .select()
          .from(groups)
          .where(eq(groups.id, input.targetGroupId))
          .limit(1);

        if (!targetGroup) {
          throw new AppError(404, ERROR_CODES.NOT_FOUND);
        }

        if (mem.groupLocked || targetGroup.locked) {
          // After the lock a player who has not played can still move to another group of the same
          // division (DIV-003 AC2); the unplayed fixtures of both groups are regenerated (DIV-008 AC3).
          if (mem.groupLocked && targetGroup.locked && targetGroup.divisionId === mem.divisionId) {
            const moved = await relocatePlayerAfterLock(
              tx,
              { playerId: input.playerId, targetDivisionId: mem.divisionId, targetGroupId: input.targetGroupId },
              actorWho
            );
            return { success: true as const, unevenWarning: moved.unevenWarning };
          }
          throw new AppError(409, ERROR_CODES.MATCH_LOCKED);
        }

        if (targetGroup.divisionId !== mem.divisionId) {
          throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'targetGroupId');
        }

        // Get max position in target group
        const targetMembers = await tx
          .select({ position: groupMemberships.position })
          .from(groupMemberships)
          .where(eq(groupMemberships.groupId, input.targetGroupId));

        const maxPos = targetMembers.reduce((m, t) => Math.max(m, t.position), 0);
        const newPosition = maxPos + 1;

        const movedRows = await tx.update(groupMemberships).set({ groupId: input.targetGroupId, position: newPosition }).where(eq(groupMemberships.id, mem.id)).returning({ id: groupMemberships.id });
        if (movedRows.length !== 1) throw new AppError(404, ERROR_CODES.NOT_FOUND);

        // Check uneven sizes
        const groupMembersList = await tx
          .select({ groupId: groupMemberships.groupId })
          .from(groupMemberships)
          .innerJoin(groups, eq(groupMemberships.groupId, groups.id))
          .where(eq(groups.divisionId, mem.divisionId));

        const countsByGroup = new Map<string, number>();
        for (const gm of groupMembersList) {
          countsByGroup.set(gm.groupId, (countsByGroup.get(gm.groupId) || 0) + 1);
        }
        const sizes = Array.from(countsByGroup.values());
        const minSize = sizes.length > 0 ? Math.min(...sizes) : 0;
        const maxSize = sizes.length > 0 ? Math.max(...sizes) : 0;
        let unevenWarning: string | undefined;
        if (maxSize - minSize > 1) {
          unevenWarning = 'UNEVEN_GROUP_SIZES';
        }

        await auditService.record(tx as unknown as Db, {
          who: actorWho,
          what: 'division.move_player',
          before: { playerId: input.playerId, oldGroupId: mem.groupId },
          after: { playerId: input.playerId, newGroupId: input.targetGroupId },
        });

        return { success: true as const, unevenWarning };
      });
    },

    async placePlayerInGroup(db, divisionId, input, actorWho = 'admin@tournaments.sk') {
      return await db.transaction(async (tx) => {
        const txDb = tx as unknown as Db;
        const div = await loadDivisionForPins(txDb, divisionId);

        const [player] = await tx.select().from(players).where(eq(players.id, input.playerId)).limit(1);
        if (!player) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'playerId');
        if (player.status !== 'active' || player.divisionId !== div.id) {
          throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'playerId');
        }

        let divGroups = await tx.select().from(groups).where(eq(groups.divisionId, div.id));
        let target: (typeof divGroups)[number] | undefined;
        if (input.groupId !== undefined) {
          target = divGroups.find((g) => g.id === input.groupId);
          if (!target) {
            const [other] = await tx.select().from(groups).where(eq(groups.id, input.groupId)).limit(1);
            throw other
              ? new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'groupId')
              : new AppError(404, ERROR_CODES.NOT_FOUND, 'groupId');
          }
        } else {
          // Before the first draw no groups exist: create the division's groups now, sized for the
          // current active players, under the names the draw uses, so the draw reuses them.
          // Until a draw has run, create every group the current player count needs that is still missing.
          if (!(await isDivisionDrawn(txDb, div))) {
            const activeCount = (await getAdminPlayers(txDb, { status: 'active' }, div.tournamentId)).filter((p) => p.divisionId === div.id).length;
            const sizes = rules.groupSizes(activeCount, { targetSize: div.groupSize, groupCount: effectiveGroupCount(div, activeCount) });
            for (let i = 0; i < sizes.length; i++) {
              const name = `Skupina ${String.fromCharCode(65 + i)}`;
              if (!divGroups.some((g) => g.name === name)) {
                await tx.insert(groups).values({ id: randomUUID(), divisionId: div.id, name, pinned: false, locked: false });
              }
            }
            divGroups = await tx.select().from(groups).where(eq(groups.divisionId, div.id));
          }
          const wanted = `Skupina ${String.fromCharCode(64 + (input.groupNumber ?? 0))}`;
          target = divGroups.find((g) => g.name === wanted);
          if (!target) throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'groupNumber');
        }

        const existing = await loadMembershipInDivision(txDb, div.id, player.id);
        let result: typeof groupMemberships.$inferSelect;
        if (existing && existing.groupId === target.id) {
          [result] = await tx.update(groupMemberships).set({ preAssigned: true, updatedAt: new Date() }).where(eq(groupMemberships.id, existing.id)).returning();
        } else {
          const targetMembers = await tx.select({ position: groupMemberships.position }).from(groupMemberships).where(eq(groupMemberships.groupId, target.id));
          const position = targetMembers.reduce((m, t) => Math.max(m, t.position), 0) + 1;
          if (existing) {
            [result] = await tx.update(groupMemberships).set({ groupId: target.id, position, preAssigned: true, updatedAt: new Date() }).where(eq(groupMemberships.id, existing.id)).returning();
          } else {
            [result] = await tx.insert(groupMemberships).values({ id: randomUUID(), groupId: target.id, playerId: player.id, position, pinned: false, preAssigned: true }).returning();
          }
        }

        await auditService.record(txDb, {
          who: actorWho,
          what: 'division.place_player',
          // The audit redaction hides keys containing "pin", so the flags are recorded as fixed / placed.
          before: { divisionId: div.id, groupId: existing?.groupId ?? null, fixed: existing?.pinned ?? false, placed: existing?.preAssigned ?? false },
          after: { divisionId: div.id, groupId: target.id, fixed: result.pinned, placed: result.preAssigned },
          playerId: player.id,
        });
        return toPlaced(result);
      });
    },

    async setPlayerPin(db, divisionId, input, actorWho = 'admin@tournaments.sk') {
      return await db.transaction(async (tx) => {
        const txDb = tx as unknown as Db;
        const div = await loadDivisionForPins(txDb, divisionId);

        const [player] = await tx.select().from(players).where(eq(players.id, input.playerId)).limit(1);
        if (!player) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'playerId');
        // Pinning needs an active player of this division; unpinning must always be possible.
        if (input.pinned && (player.status !== 'active' || player.divisionId !== div.id)) {
          throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'playerId');
        }

        const existing = await loadMembershipInDivision(txDb, div.id, player.id);
        if (!existing) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'playerId');

        // Unpinning releases the player completely: a placed player is released too. Before any draw the
        // membership exists only because of the placement, so releasing it removes it (the player is unplaced again).
        let result: typeof groupMemberships.$inferSelect;
        let removedPlace = false;
        if (!input.pinned) {
          if (!(await isDivisionDrawn(txDb, div))) {
            const removed = await tx.delete(groupMemberships).where(eq(groupMemberships.id, existing.id)).returning();
            if (removed.length !== 1) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'playerId');
            removedPlace = true;
            result = { ...removed[0], pinned: false, preAssigned: false };
          } else {
            [result] = await tx.update(groupMemberships).set({ pinned: false, preAssigned: false, updatedAt: new Date() }).where(eq(groupMemberships.id, existing.id)).returning();
          }
        } else {
          [result] = await tx.update(groupMemberships).set({ pinned: true, updatedAt: new Date() }).where(eq(groupMemberships.id, existing.id)).returning();
        }
        if (!result) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'playerId');

        await auditService.record(txDb, {
          who: actorWho,
          what: input.pinned ? 'division.pin_player' : 'division.unpin_player',
          before: { groupId: existing.groupId, fixed: existing.pinned, placed: existing.preAssigned },
          after: { groupId: removedPlace ? null : result.groupId, fixed: result.pinned, placed: result.preAssigned },
          playerId: player.id,
        });
        return { ...toPlaced(result), groupId: removedPlace ? null : result.groupId };
      });
    },

    async setGroupPin(db, divisionId, input, actorWho = 'admin@tournaments.sk') {
      return await db.transaction(async (tx) => {
        const txDb = tx as unknown as Db;
        const div = await loadDivisionForPins(txDb, divisionId);

        const [grp] = await tx.select().from(groups).where(eq(groups.id, input.groupId)).limit(1);
        if (!grp) throw new AppError(404, ERROR_CODES.NOT_FOUND, 'groupId');
        if (grp.divisionId !== div.id) throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'groupId');

        const members = await tx.select({ id: groupMemberships.id }).from(groupMemberships).where(eq(groupMemberships.groupId, grp.id));
        if (input.pinned && members.length === 0) {
          throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'groupId');
        }

        const [result] = await tx.update(groups).set({ pinned: input.pinned, updatedAt: new Date() }).where(eq(groups.id, grp.id)).returning();

        await auditService.record(txDb, {
          who: actorWho,
          what: input.pinned ? 'division.pin_group' : 'division.unpin_group',
          before: { divisionId: div.id, groupId: grp.id, fixed: grp.pinned },
          after: { divisionId: div.id, groupId: grp.id, fixed: result.pinned, memberCount: members.length },
        });
        return { id: result.id, name: result.name, pinned: result.pinned };
      });
    },

    async lockDivisionGroupsAndGenerateFixtures(db, divisionId, _input = {}, actorWho = 'admin@tournaments.sk') {
      return await db.transaction(async (tx) => {
        await lockDivisionGroups(tx as unknown as Db, divisionId);
        const [div] = await tx.select().from(divisions).where(eq(divisions.id, divisionId)).limit(1);
        if (!div) {
          throw new AppError(404, ERROR_CODES.NOT_FOUND);
        }

        const divisionGroups = await tx.select().from(groups).where(eq(groups.divisionId, divisionId));
        if (divisionGroups.length === 0) {
          throw new AppError(400, ERROR_CODES.VALIDATION_ERROR);
        }
        // A second lock must not create the fixtures again.
        if (divisionGroups.some((g) => g.locked) || div.stage === 'group_stage' || div.stage === 'playoffs' || div.stage === 'completed') {
          throw new AppError(409, ERROR_CODES.MATCH_LOCKED);
        }

        // Every active player of the division needs a place before the groups lock: groups that exist
        // only because some players were placed must be completed by a draw or a start first.
        const activeInDivision = (await getAdminPlayers(tx as unknown as Db, { status: 'active' }, div.tournamentId)).filter((p) => p.divisionId === divisionId);
        const placedRows = await tx
          .select({ playerId: groupMemberships.playerId })
          .from(groupMemberships)
          .innerJoin(groups, eq(groupMemberships.groupId, groups.id))
          .where(eq(groups.divisionId, divisionId));
        const placedIds = new Set(placedRows.map((r) => r.playerId));
        if (activeInDivision.some((p) => !placedIds.has(p.id))) {
          throw new AppError(409, ERROR_CODES.INVALID_STATE, 'playerId');
        }
        // Nobody may sit in a group who is no longer an active player of this division (withdrawn after
        // the start, split off, moved): refuse instead of deleting rows silently.
        const activeIdsHere = new Set(activeInDivision.map((p) => p.id));
        if (placedRows.some((r) => !activeIdsHere.has(r.playerId))) {
          throw new AppError(409, ERROR_CODES.INVALID_STATE, 'playerId');
        }
        // #821 (DIV-008 Default): a group of 0 or 1 players has no match to play, so the lock is refused
        // until the admin moves players into it or the groups are drawn again.
        const sizeOf = new Map<string, number>(divisionGroups.map((g) => [g.id, 0]));
        const memberRows = await tx
          .select({ groupId: groupMemberships.groupId })
          .from(groupMemberships)
          .innerJoin(groups, eq(groupMemberships.groupId, groups.id))
          .where(eq(groups.divisionId, divisionId));
        for (const r of memberRows) sizeOf.set(r.groupId, (sizeOf.get(r.groupId) ?? 0) + 1);
        if ([...sizeOf.values()].some((n) => n < 2)) {
          throw new AppError(409, ERROR_CODES.INVALID_STATE, 'groupSize');
        }

        // Lock all groups in this division
        await tx.update(groups).set({ locked: true }).where(eq(groups.divisionId, divisionId));

        // Move division stage to group_stage (DIV-008 AC1)
        await tx.update(divisions).set({ stage: 'group_stage' }).where(eq(divisions.id, divisionId));

        let totalMatchesCreated = 0;

        for (const grp of divisionGroups) {
          // Get memberships for this group ordered by position (draw position only - Comment 1, #48)
          const mems = await tx
            .select({ playerId: groupMemberships.playerId, position: groupMemberships.position })
            .from(groupMemberships)
            .where(eq(groupMemberships.groupId, grp.id))
            .orderBy(groupMemberships.position);

          const playerIds = mems.map((m) => m.playerId);
          if (playerIds.length < 2) continue;

          // Generate Berger schedule via RUL-004
          const roundsList = rules.bergerRounds(playerIds.length);
          let roundIdx = 1;
          for (const roundPairs of roundsList) {
            const roundNumber = roundIdx++;
            for (const matchPair of roundPairs) {
              const playerAId = playerIds[matchPair[0] - 1];
              const playerBId = playerIds[matchPair[1] - 1];

              // Skip bye if any (null or undefined)
              if (!playerAId || !playerBId) continue;

              const bestOf = await resolveMatchBestOf(tx as unknown as Db, divisionId, 'group', roundNumber);

              const matchId = randomUUID();
              await tx.insert(matches).values({
                id: matchId,
                divisionId,
                groupId: grp.id,
                stage: 'group',
                round: roundNumber,
                playerAId,
                playerBId,
                status: 'scheduled',
                bestOf,
              });
              totalMatchesCreated++;
            }
          }
        }

        // DIV-008 AC2: the new matches enter the table queues in the same transaction.
        await refillTableQueues(tx, { tournamentId: div.tournamentId, actorWho });

        const [updatedDiv] = await tx.select().from(divisions).where(eq(divisions.id, divisionId)).limit(1);

        await auditService.record(tx as unknown as Db, {
          who: actorWho,
          what: 'division.lock_groups',
          after: {
            divisionId,
            stage: updatedDiv.stage,
            matchesCount: totalMatchesCreated,
          },
        });

        const lockedGroups = await tx.select().from(groups).where(eq(groups.divisionId, divisionId));

        return {
          groups: lockedGroups.map((g) => ({ id: g.id, name: g.name, locked: g.locked })),
          matchesCount: totalMatchesCreated,
        };
      });
    },
  };
}

export const divisionsService = createDivisionsService();
