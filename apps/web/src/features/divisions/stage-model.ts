import { isNoAnswer, RpcError, RpcNetworkError } from '@/lib/rpc';
import type { AdminDivision } from './divisions-model';

export type Stage = AdminDivision['stage'];

/** The five stages in their order (DIV-004 AC1). A stage never moves back. */
export const STAGES: readonly Stage[] = ['pool', 'started', 'group_stage', 'playoffs', 'completed'];

/**
 * The one move a card offers next. `start` is pool -> started (POST /start), `lock` is started -> group_stage (POST /lock).
 * `bracket` is group_stage -> playoffs and playoffs -> completed: they are shown, not offered, until the bracket exists
 * (BRK-001 item 3: confirming the bracket moves the division on, and a stage never goes back).
 */
export type StageMove =
  | { kind: 'start' | 'lock' }
  | { kind: 'bracket'; next: 'playoffs' | 'completed' }
  /** DIV-005 item 4 (#893): a started division straight to its bracket goes on in the bracket preview (draw, confirm). */
  | { kind: 'openBracket' }
  | null;

/**
 * DIV-005 item 4 (#893) is retired by #1321: no division goes straight to its bracket any more; a stored
 * `straight_to_bracket` choice is ignored, as the server ignores it. Kept so the stage screens' straight paths stay off
 * until their removal.
 */
export function goesStraight(_division: Pick<AdminDivision, 'smallDivisionChoice'>): boolean {
  return false;
}

export function nextStageMove(stage: Stage, straight = false): StageMove {
  switch (stage) {
    case 'pool':
      return { kind: 'start' };
    case 'started':
      return straight ? { kind: 'openBracket' } : { kind: 'lock' };
    case 'group_stage':
      return { kind: 'bracket', next: 'playoffs' };
    case 'playoffs':
      return { kind: 'bracket', next: 'completed' };
    case 'completed':
      return null;
  }
}

/** Starting and locking are the two moves this screen sends. */
export type SentMove = 'start' | 'lock';

/**
 * The lines the confirmation lists for a move. Each one is true for the server code in `service.ts`:
 * - start (`startDivision`): the division takes the players it counts (DIV-004 item 3) and the groups are generated now;
 *   registration stays as the admin set it (a start does not close it, #1317); the start time is
 *   recorded (lockedSummary), groups stay editable until the lock (`loadDivisionForPins` refuses only group_stage and
 *   later), and rename, split, merge and rule edits refuse any stage but pool.
 * - lock (`lockDivisionGroupsAndGenerateFixtures`): the groups lock, the Berger matches of every group are created in
 *   the same transaction, and the first of them enter the table queues (`refillTableQueues` fills the queues to a limited
 *   depth; the rest follow as tables free up). Every active player needs a place first, and the stage moves on.
 * The stage itself never goes back (`updateDivisionStage` refuses a backward move; the moves here only go forward).
 */
export type ConfirmLine =
  | 'start.draws'
  | 'start.straight'
  | 'start.time'
  | 'start.stillEditable'
  | 'start.noRename'
  | 'start.format'
  | 'lock.locks'
  | 'lock.matches'
  | 'lock.queues'
  | 'lock.everyPlayer'
  | 'noBack';

export function confirmLines(move: SentMove, straight = false): ConfirmLine[] {
  // DIV-005 item 4 (#893): straight to the bracket, the start creates no groups; the draw follows in the bracket preview.
  if (move === 'start' && straight) return ['start.straight', 'start.time', 'start.noRename', 'start.format', 'noBack'];
  return move === 'start'
    ? ['start.draws', 'start.time', 'start.stillEditable', 'start.noRename', 'start.format', 'noBack']
    : // #1234: the step starts the group matches; the confirmation leads with what starts, then that the groups freeze.
      ['lock.matches', 'lock.queues', 'lock.locks', 'lock.everyPlayer', 'noBack'];
}

/** The stage a sent move moves the division to. */
export function movesTo(move: SentMove): Stage {
  return move === 'start' ? 'started' : 'group_stage';
}

export type MoveFailure =
  | 'moved' // MATCH_LOCKED: another admin moved the division already
  | 'gone' // 404: the division no longer exists
  | 'notDrawn' // lock: the groups do not exist yet (400, no field)
  | 'empty' // start: the division has no players (400, field divisionId)
  | 'placedNoRoom' // start: a hand-placed player does not fit the new group count (409 CONFLICT, field groupId): permanent
  | 'seeds' // start: the picked seeds were refused (DIV-011 item 4: a pinned, unknown or repeated player; 400, field seeds)
  | 'smallChoice' // start: the small-division choice is straight to the bracket, which cannot start yet (DIV-005 item 3)
  | 'playerGroup' // lock: an active player has no group, or a withdrawn one is still in a group (409, field playerId)
  | 'smallGroup' // lock: a group holds 0 or 1 players (409 INVALID_STATE, field groupSize; DIV-008 Default, #821)
  | 'session' // 401: the admin session ended
  | 'noAnswer' // no answer: the move may or may not have happened
  | 'retry' // 409 CONFLICT or REQUEST_IN_PROGRESS: an earlier attempt may be running
  | 'other'; // any other refusal: its error code is shown

export interface MoveFailureInfo {
  failure: MoveFailure;
  /** The server's code, shown for `other` only. */
  code?: string;
  /** Whether the list reloads so the card shows the stage the server has. A session that ended is not reloaded. */
  refresh: boolean;
  /** Whether the dialog stays open with the same move ready to send again (only a lost answer). */
  keepDialog: boolean;
}

/** Maps a refused or lost move to what the screen shows (DIV-004 items 1 and 2, the refusals listed in #273). */
export function moveFailureOf(move: SentMove, error: unknown): MoveFailureInfo {
  if (isNoAnswer(error) || error instanceof RpcNetworkError) {
    return { failure: 'noAnswer', refresh: true, keepDialog: true };
  }
  if (!(error instanceof RpcError)) return { failure: 'other', code: 'INTERNAL_ERROR', refresh: true, keepDialog: false };
  if (error.status === 401) return { failure: 'session', refresh: false, keepDialog: false };
  if (error.code === 'MATCH_LOCKED') return { failure: 'moved', refresh: true, keepDialog: false };
  if (error.status === 404) return { failure: 'gone', refresh: true, keepDialog: false };
  if (error.status === 409 && error.code === 'INVALID_STATE' && error.field === 'smallDivisionChoice') return { failure: 'smallChoice', refresh: false, keepDialog: false };
  if (move === 'lock' && error.status === 409 && error.code === 'INVALID_STATE' && error.field === 'groupSize') return { failure: 'smallGroup', refresh: true, keepDialog: false };
  if (error.status === 409 && error.code === 'INVALID_STATE') return { failure: 'playerGroup', refresh: true, keepDialog: false };
  if (error.status === 400 && error.code === 'VALIDATION_ERROR') {
    if (move === 'start' && error.field === 'divisionId') return { failure: 'empty', refresh: true, keepDialog: false };
    if (move === 'start' && error.field === 'seeds') return { failure: 'seeds', refresh: true, keepDialog: false };
    if (move === 'lock') return { failure: 'notDrawn', refresh: true, keepDialog: false };
  }
  if (move === 'start' && error.status === 409 && error.code === 'CONFLICT' && error.field === 'groupId') {
    return { failure: 'placedNoRoom', refresh: true, keepDialog: false };
  }
  if (error.code === 'CONFLICT' || error.code === 'REQUEST_IN_PROGRESS') return { failure: 'retry', refresh: true, keepDialog: false };
  return { failure: 'other', code: error.code, refresh: true, keepDialog: false };
}

/** One group as the lock confirmation needs it: its name and how many players it holds (DIV-008 AC1). */
export interface GroupSize {
  name: string;
  players: number;
}

/**
 * What the lock confirmation says about the groups: their count, the players in them, and the groups that will have no
 * match. `lockGroupsAndGenerateFixtures` makes Berger matches only for a group with two or more players (`playerIds.length < 2`
 * continues), and the server refuses the lock while such a group exists (#821, DIV-008 Default; the refusal is `smallGroup`).
 */
export function lockSizeSummary(groups: readonly GroupSize[]): {
  groups: number;
  players: number;
  withoutMatches: Array<{ name: string; kind: 'empty' | 'one' }>;
} {
  return {
    groups: groups.length,
    players: groups.reduce((sum, group) => sum + group.players, 0),
    withoutMatches: groups.flatMap((group) => (group.players >= 2 ? [] : [{ name: group.name, kind: group.players === 0 ? ('empty' as const) : ('one' as const) }])),
  };
}

/** The tournament's bracket preview (`/admin/t/<id>/bracket`), from this admin screen's path (`/admin/t/<id>/<screen>`). */
export function bracketHref(pathname: string = typeof window === 'undefined' ? '' : window.location.pathname): string {
  const match = /^(\/admin\/t\/[^/]+)\//.exec(pathname);
  return match ? `${match[1]}/bracket` : 'bracket';
}
