/** One member of a group, as the admin groups read answers it (`GET /api/admin/divisions/:id/groups`). */
export interface BoardMember {
  playerId: string;
  name: string;
  position: number;
  pinned: boolean;
  preAssigned: boolean;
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
 * another group. A locked group cannot be changed on this board. DIV-003 AC2 lets the admin move a player who has
 * not played after the lock, through the same POST /move; that control is not built here.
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
export function movablePlayers(groups: readonly BoardGroup[]): Array<{ playerId: string; name: string; groupName: string }> {
  return groups.flatMap((g) => (g.locked ? [] : g.members.map((m) => ({ playerId: m.playerId, name: m.name, groupName: g.name }))));
}

/** The player id carried by a drag (native drag events; no drag library). Missing or empty data gives null. */
export function readDraggedPlayerId(dataTransfer: { getData(type: string): string } | null | undefined): string | null {
  const value = dataTransfer?.getData('text/plain') ?? '';
  return value.trim() === '' ? null : value.trim();
}
