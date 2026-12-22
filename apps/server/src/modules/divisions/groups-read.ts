import { asc, eq, sql } from 'drizzle-orm';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { divisions } from './schema.js';
import { groups, groupMemberships } from './group-schema.js';
import { players } from '../registration/schema.js';

/** One member of a group as the admin groups board shows it. Never age, sex, phone, email or tokens. */
export interface AdminGroupMember {
  playerId: string;
  name: string;
  /** REG-008 item 6: null when none. */
  nickname: string | null;
  position: number;
  pinned: boolean;
  preAssigned: boolean;
  /** The club-player mark (ADM-018), for the board's share warning (ADM-019 item 3). Admin read only, never public. */
  clubPlayer: boolean;
}

export interface AdminGroupWithMembers {
  id: string;
  name: string;
  locked: boolean;
  pinned: boolean;
  members: AdminGroupMember[];
}

/**
 * Admin read of one division's groups with their members (DIV-007, groups board).
 * Two queries: the division (404 when unknown) and one join of groups, memberships and player names.
 * Groups are in Slovak collation order; members are by position. A group with no members is still listed.
 */
export async function listDivisionGroupsWithMembers(db: Db, divisionId: string): Promise<AdminGroupWithMembers[]> {
  const [division] = await db.select({ id: divisions.id }).from(divisions).where(eq(divisions.id, divisionId)).limit(1);
  if (!division) throw new AppError(404, ERROR_CODES.NOT_FOUND);

  const rows = await db
    .select({
      groupId: groups.id,
      groupName: groups.name,
      locked: groups.locked,
      groupPinned: groups.pinned,
      playerId: groupMemberships.playerId,
      position: groupMemberships.position,
      memberPinned: groupMemberships.pinned,
      preAssigned: groupMemberships.preAssigned,
      playerName: players.name,
      nickname: players.nickname,
      clubPlayer: players.clubPlayer,
    })
    .from(groups)
    .leftJoin(groupMemberships, eq(groupMemberships.groupId, groups.id))
    .leftJoin(players, eq(players.id, groupMemberships.playerId))
    .where(eq(groups.divisionId, divisionId))
    .orderBy(sql`${groups.name} COLLATE "sk_sk_icu" ASC`, asc(groups.id), asc(groupMemberships.position), asc(groupMemberships.playerId));

  const byId = new Map<string, AdminGroupWithMembers>();
  for (const row of rows) {
    let group = byId.get(row.groupId);
    if (!group) {
      group = { id: row.groupId, name: row.groupName, locked: row.locked, pinned: row.groupPinned, members: [] };
      byId.set(row.groupId, group);
    }
    if (row.playerId !== null && row.position !== null && row.playerName !== null) {
      group.members.push({
        playerId: row.playerId,
        name: row.playerName,
        nickname: row.nickname,
        position: row.position,
        pinned: row.memberPinned ?? false,
        preAssigned: row.preAssigned ?? false,
        clubPlayer: row.clubPlayer ?? false,
      });
    }
  }
  return [...byId.values()];
}
