import { clubShareWarnings } from '@tournaments/rules';

/** One member of a group, as the admin groups read answers it (`GET /api/admin/divisions/:id/groups`). */
export interface BoardMember {
  playerId: string;
  name: string;
  /** REG-008 item 6: null or absent when the player has none. */
  nickname?: string | null;
  position: number;
  pinned: boolean;
  preAssigned: boolean;
  /** The club-player mark (ADM-018); the admin groups read always carries it, for the share warning (ADM-019 item 3). */
  clubPlayer?: boolean;
}

/** One group of a division with its members, by position. */
export interface BoardGroup {
  id: string;
  name: string;
  locked: boolean;
  pinned: boolean;
  members: BoardMember[];
}

/** Where a player sits now: the group and the member row. */
export function findMember(groups: readonly BoardGroup[], playerId: string): { group: BoardGroup; member: BoardMember } | undefined {
  for (const group of groups) {
    const member = group.members.find((m) => m.playerId === playerId);
    if (member) return { group, member };
  }
  return undefined;
}

/**
 * A move this board offers (DIV-007 AC1): both the player's group and the target are unlocked and the target is
 * another group. A locked group cannot be changed on this board: a player who has not played moves out of a locked
 * group through `LockedMovePanel` (DIV-003 AC2), a separate confirmed action outside the staged preview.
 */
export function canMove(groups: readonly BoardGroup[], playerId: string, targetGroupId: string): boolean {
  const from = findMember(groups, playerId);
  const target = groups.find((g) => g.id === targetGroupId);
  if (!from || !target) return false;
  return !from.group.locked && !target.locked && from.group.id !== target.id;
}

/** A swap the server accepts from the board: two different players in two different unlocked groups. */
export function canSwap(groups: readonly BoardGroup[], playerA: string, playerB: string): boolean {
  if (playerA === playerB) return false;
  const a = findMember(groups, playerA);
  const b = findMember(groups, playerB);
  if (!a || !b) return false;
  return !a.group.locked && !b.group.locked && a.group.id !== b.group.id;
}

/** Players the board may pick for a move or swap: only members of unlocked groups. */
export function movablePlayers(groups: readonly BoardGroup[]): Array<{ playerId: string; name: string; nickname?: string | null; groupName: string }> {
  return groups.flatMap((g) => (g.locked ? [] : g.members.map((m) => ({ playerId: m.playerId, name: m.name, nickname: m.nickname, groupName: g.name }))));
}

/** The player id carried by a drag (native drag events; no drag library). Missing or empty data gives null. */
export function readDraggedPlayerId(dataTransfer: { getData(type: string): string } | null | undefined): string | null {
  const value = dataTransfer?.getData('text/plain') ?? '';
  return value.trim() === '' ? null : value.trim();
}

/**
 * One change the admin has made on the board and not yet saved (DIV-007 AC3). A move or a swap; the names are kept for
 * the preview, so it reads the same as the change that will be saved.
 */
export type StagedChange =
  | { kind: 'move'; playerId: string; name: string; fromName: string; targetGroupId: string; targetName: string; uncertain?: boolean }
  | { kind: 'swap'; player1Id: string; name1: string; player2Id: string; name2: string; uncertain?: boolean };

/**
 * The board with every staged change applied, in the order they were made (DIV-007 AC3: the preview). A change that no
 * longer finds its player or group is skipped; positions are renumbered by the order of the members. A pinned or
 * pre-assigned player keeps its flags when it moves (DIV-007 default).
 */
export function applyStaged(groups: readonly BoardGroup[], changes: readonly StagedChange[]): BoardGroup[] {
  const board: BoardGroup[] = groups.map((g) => ({ ...g, members: [...g.members] }));
  for (const change of changes) {
    // An uncertain change (a save that got no answer) is not shown on top of the board: the board is what the server has.
    if (change.uncertain) continue;
    if (change.kind === 'move') {
      const from = findMember(board, change.playerId);
      const target = board.find((g) => g.id === change.targetGroupId);
      if (!from || !target) continue;
      from.group.members = from.group.members.filter((m) => m !== from.member);
      target.members = [...target.members, from.member];
    } else {
      const a = findMember(board, change.player1Id);
      const b = findMember(board, change.player2Id);
      if (!a || !b) continue;
      a.group.members = a.group.members.map((m) => (m === a.member ? b.member : m));
      b.group.members = b.group.members.map((m) => (m === b.member ? a.member : m));
    }
  }
  return board.map((g) => ({ ...g, members: g.members.map((m, index) => ({ ...m, position: index + 1 })) }));
}

/** The changes that still apply to a board, in order: a change the board no longer allows is dropped (a stale preview). */
export function keepValid(groups: readonly BoardGroup[], changes: readonly StagedChange[]): StagedChange[] {
  let board: BoardGroup[] = [...groups];
  const kept: StagedChange[] = [];
  for (const change of changes) {
    // An uncertain change stays: it is sent again with its request id, and the server answers for it once.
    if (change.uncertain) {
      kept.push(change);
      continue;
    }
    const allowed = change.kind === 'move' ? canMove(board, change.playerId, change.targetGroupId) : canSwap(board, change.player1Id, change.player2Id);
    if (!allowed) continue;
    kept.push(change);
    board = applyStaged(board, [change]);
  }
  return kept;
}

/** What the board looks like as a whole, for telling whether it changed since a preview was made (members, order, locks, pins). */
export function boardSignature(groups: readonly BoardGroup[]): string {
  return JSON.stringify(groups.map((g) => [g.id, g.locked, g.pinned, g.members.map((m) => [m.playerId, m.pinned, m.preAssigned])]));
}

/**
 * The uneven-sizes rule of the server (DIV-007 AC2): sizes that differ by more than one, or a group under three players.
 * The move is still allowed; the board only warns.
 */
export function hasUnevenSizes(groups: readonly BoardGroup[]): boolean {
  // Empty groups are left out, as the server does (relocate.ts): sizes of the groups that have members.
  const sizes = groups.filter((g) => g.members.length > 0).map((g) => g.members.length);
  if (sizes.length === 0) return false;
  return Math.max(...sizes) - Math.min(...sizes) > 1 || Math.min(...sizes) < 3;
}

/** A group over the club-player threshold on the board (ADM-019 item 3): its name and its count of club players. */
export interface ClubGroupWarning {
  groupId: string;
  name: string;
  clubCount: number;
}

/**
 * ADM-019 item 3 after the draw and its board Default: the groups of the board (the preview, with unsaved changes
 * applied) whose club players are strictly more than a quarter of the group, by `clubShareWarnings` on the real groups.
 * Once the division's groups are locked nothing is checked. Only the per-group warnings are kept: on drawn groups the
 * division-wide limit always comes with a named group over the threshold.
 */
export function boardClubWarnings(groups: readonly BoardGroup[]): ClubGroupWarning[] {
  if (groups.length === 0 || groups.every((g) => g.locked)) return [];
  const counts = groups.map((g) => g.members.filter((m) => m.clubPlayer).length);
  const { groups: over } = clubShareWarnings({
    sizes: groups.map((g) => g.members.length),
    clubCount: counts.reduce((sum, n) => sum + n, 0),
    placedClubPerGroup: counts,
  });
  return over.flatMap((index) => {
    const g = groups[index];
    return g && !g.locked ? [{ groupId: g.id, name: g.name, clubCount: counts[index] ?? 0 }] : [];
  });
}
