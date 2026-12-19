import { RpcError, isNoAnswer } from '@/lib/rpc';
import { sortSlovak } from '@/lib/sort';
import { SMALL_DIVISION_MIN_PLAYERS, sortDivisions, type AdminDivision } from './divisions-model';

/**
 * What `GET /api/admin/divisions/suggestion` answers (DIV-002 AC1). `counts` lists the open divisions the suggestion may
 * use (a division with no suggested player is listed with 0); `flagged` counts only the suggested players of a division,
 * not the players it already has, so the review counts the division itself (see `afterAccept`).
 */
export interface SuggestionReply {
  assignments: Array<{ playerId: string; divisionId: string }>;
  counts: Array<{ divisionId: string; count: number }>;
  unplaced: string[];
  flagged: string[];
  /** DIV-002 item 5 (#1110): players who fit more than one division (overlapping ranges); absent from older servers. */
  fitsTwo?: string[];
}

/** A player as the admin players list answers it, reduced to what the review shows. Names, age and sex are admin-only. */
export interface SplitPlayer {
  id: string;
  name: string;
  age: number | null;
  sex: string | null;
  status: string;
  divisionId: string | null;
  divisionManual: boolean;
}

/** Why a player has no division in the suggestion (DIV-002 AC1): only a reason the app can tell truthfully. */
export type UnplacedReason = 'missingAgeAndSex' | 'missingAge' | 'missingSex' | 'closedOnly' | 'noFit';

/** One player of the review: what the suggestion says and what the admin will send. */
export interface ReviewRow {
  playerId: string;
  name: string;
  age: number | null;
  sex: 'male' | 'female' | null;
  /** The division the suggestion gives, or null for an unplaced player. */
  suggested: string | null;
  /** Set only for an unplaced player. */
  reason: UnplacedReason | null;
  /** The division the admin chose, or null: the player is left out and the server does not touch them. */
  chosen: string | null;
  /** DIV-002 item 5: the player fits two divisions, so the suggestion took the narrowest; the admin may change it. */
  fitsTwo: boolean;
}

/**
 * What the admin saw: the rows, the open divisions and a fingerprint of the server data behind them. Accepting sends
 * exactly these rows; when the fingerprint no longer matches the data, the review is stale and cannot be accepted.
 */
export interface Review {
  rows: ReviewRow[];
  targets: AdminDivision[];
  /** Active players each target had when the review opened: the counts come from this snapshot, never from live data. */
  existing: Record<string, number>;
  /** The data the review depends on, at the time it opened (see basisOf). */
  basis: string;
}

/** A count of one open division after accepting the review (DIV-002 AC4). */
export interface TargetCount {
  divisionId: string;
  name: string;
  /** The players the suggestion gives it (the server's count). */
  suggested: number;
  /** Active players it already has. */
  existing: number;
  /** What it will have after accepting: `existing` plus the rows the admin keeps in it. */
  after: number;
  small: boolean;
}

export interface AcceptAssignment {
  playerId: string;
  divisionId: string;
  manual: boolean;
}

/** Same rule as the server's (DIV-002): sex 'any' or equal, and the age within the inclusive range. */
export function normalizeSex(sex: string | null): 'male' | 'female' | null {
  if (sex === 'M' || sex === 'male') return 'male';
  if (sex === 'F' || sex === 'female') return 'female';
  return null;
}

export function fitsDivision(age: number, sex: 'male' | 'female', division: Pick<AdminDivision, 'minAge' | 'maxAge' | 'sexRule'>): boolean {
  if (division.sexRule !== 'any' && division.sexRule !== sex) return false;
  return age >= division.minAge && age <= division.maxAge;
}

/**
 * The truthful reason an unplaced player has no division. Missing data first; a player who fits only a division that is no
 * longer open is told so; otherwise no open division fits. The server gives no reason, so this is read from the data.
 */
export function reasonOf(player: Pick<SplitPlayer, 'age' | 'sex'>, closed: readonly AdminDivision[]): UnplacedReason {
  const age = player.age;
  const sex = normalizeSex(player.sex);
  if (age === null && sex === null) return 'missingAgeAndSex';
  if (age === null) return 'missingAge';
  if (sex === null) return 'missingSex';
  return closed.some((division) => fitsDivision(age, sex, division)) ? 'closedOnly' : 'noFit';
}

/**
 * The data a review depends on: its rows (for each row player: still waiting, and the division the suggestion gives them
 * now) and its targets (for each: still open, and how many active players it has). Anything else (an unrelated waiting
 * player, a rename, a player in another division) does not make the review stale.
 */
export function basisOf(
  rows: readonly Pick<ReviewRow, 'playerId'>[],
  targets: readonly Pick<AdminDivision, 'id'>[],
  suggestion: SuggestionReply,
  players: readonly SplitPlayer[],
): string {
  const suggestedBy = new Map(suggestion.assignments.map((a) => [a.playerId, a.divisionId]));
  const open = new Set(suggestion.counts.map((c) => c.divisionId));
  const playerById = new Map(players.map((p) => [p.id, p]));
  const rowState = rows.map((row) => {
    const player = playerById.get(row.playerId);
    const waiting = player !== undefined && player.status === 'active' && player.divisionId === null && !player.divisionManual;
    return [row.playerId, waiting ? (suggestedBy.get(row.playerId) ?? null) : 'gone'];
  });
  const targetState = targets.map((target) => [
    target.id,
    open.has(target.id),
    players.filter((p) => p.status === 'active' && p.divisionId === target.id).length,
  ]);
  return JSON.stringify({ rows: rowState, targets: targetState });
}

/** True when the data behind an opened review changed: the review then cannot be accepted until it is read again. */
export function isStale(review: Review, suggestion: SuggestionReply | undefined, players: readonly SplitPlayer[] | undefined): boolean {
  if (!suggestion || !players) return true;
  return basisOf(review.rows, review.targets, suggestion, players) !== review.basis;
}

/** The review the admin sees: each suggested or unplaced player with the suggested division preselected. */
export function buildReview(suggestion: SuggestionReply, players: readonly SplitPlayer[], divisions: readonly AdminDivision[]): Review {
  const playerById = new Map(players.map((p) => [p.id, p]));
  const openIds = new Set(suggestion.counts.map((c) => c.divisionId));
  const targets = sortDivisions(divisions.filter((d) => openIds.has(d.id)));
  const closed = divisions.filter((d) => !openIds.has(d.id));
  const suggestedBy = new Map(suggestion.assignments.map((a) => [a.playerId, a.divisionId]));
  const fitsTwo = new Set(suggestion.fitsTwo ?? []);

  const rows: ReviewRow[] = [];
  for (const playerId of [...suggestedBy.keys(), ...suggestion.unplaced]) {
    const player = playerById.get(playerId);
    if (!player) continue;
    const suggested = suggestedBy.get(playerId) ?? null;
    rows.push({
      playerId,
      name: player.name,
      age: player.age,
      sex: normalizeSex(player.sex),
      suggested,
      reason: suggested === null ? reasonOf(player, closed) : null,
      chosen: suggested,
      fitsTwo: fitsTwo.has(playerId),
    });
  }
  const existing: Record<string, number> = {};
  for (const target of targets) existing[target.id] = players.filter((p) => p.status === 'active' && p.divisionId === target.id).length;
  const sorted = sortSlovak(rows, (row) => row.name);
  return { rows: sorted, targets, existing, basis: basisOf(sorted, targets, suggestion, players) };
}

/**
 * What each open division will have after accepting the review (DIV-002 AC4). Existing active players count; the rows the
 * admin keeps in the division are added. A division under 3 players is flagged for a merge.
 */
export function afterAccept(review: Review): TargetCount[] {
  return review.targets.map((target) => {
    const existing = review.existing[target.id] ?? 0;
    const suggested = review.rows.filter((row) => row.suggested === target.id).length;
    const added = review.rows.filter((row) => row.chosen === target.id).length;
    const after = existing + added;
    return { divisionId: target.id, name: target.name, suggested, existing, after, small: after < SMALL_DIVISION_MIN_PLAYERS };
  });
}

/** The explicit assignments the admin chose: a left-out row is not sent. `manual` is set when the choice differs from the suggestion. */
export function acceptAssignments(rows: readonly ReviewRow[]): AcceptAssignment[] {
  const out: AcceptAssignment[] = [];
  for (const row of rows) {
    if (row.chosen === null) continue;
    out.push({ playerId: row.playerId, divisionId: row.chosen, manual: row.chosen !== row.suggested });
  }
  return out;
}

/** Active players per division now, for the counts shown after an accept (DIV-002: the new counts). */
export function countsByDivision(players: readonly SplitPlayer[], divisions: readonly AdminDivision[]): Array<{ divisionId: string; name: string; active: number }> {
  return sortDivisions(divisions).map((division) => ({
    divisionId: division.id,
    name: division.name,
    active: players.filter((p) => p.status === 'active' && p.divisionId === division.id).length,
  }));
}

/** The refusal of an accept, as the review shows it: a text key, or the server's code; and whether the lists are read again. */
export interface RefusalInfo {
  key: 'locked' | 'notFound' | 'withdrawn' | 'session' | 'noAnswer' | 'other';
  code?: string;
  refresh: boolean;
}

export function refusalOf(error: unknown): RefusalInfo {
  if (isNoAnswer(error)) return { key: 'noAnswer', refresh: true };
  if (error instanceof RpcError) {
    if (error.code === 'MATCH_LOCKED') return { key: 'locked', refresh: true };
    if (error.status === 404) return { key: 'notFound', code: error.code, refresh: true };
    if (error.status === 400 && error.field === 'assignments') return { key: 'withdrawn', refresh: true };
    if (error.status === 401) return { key: 'session', refresh: false };
    return { key: 'other', code: error.code, refresh: true };
  }
  return { key: 'other', refresh: true };
}

/** The numbers an accept reply proves: assigned, skipped by hand, and the rest that the server left as they were. */
export function acceptOutcome(sent: number, reply: { assignedCount: number; skippedManual: readonly string[] }): { assigned: number; skipped: number; kept: number } {
  const assigned = reply.assignedCount;
  const skipped = reply.skippedManual.length;
  return { assigned, skipped, kept: Math.max(0, sent - assigned - skipped) };
}
