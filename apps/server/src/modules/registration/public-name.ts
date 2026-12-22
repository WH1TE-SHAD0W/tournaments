import { and, eq, ne, or, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import { nicknameKey, nicknameProblem, normaliseNickname } from '@tournaments/rules';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { searchName } from '../../lib/search.js';
import { DELETED_TOKEN_HASH, players } from './schema.js';

/** The stored choice of a player (REG-008 item 4): `showName` true always goes with no nickname (item 14). */
export interface NameChoice {
  showName: boolean;
  nickname: string | null;
}

/** REG-008 item 5: the one name public pages, TV mode and public endpoints show for a player. */
export function publicNameOf(player: { name: string } & NameChoice): string {
  return player.showName ? player.name : (player.nickname ?? '');
}

/**
 * `publicNameOf` in SQL, for every read that feeds a public answer: select it, search it and sort by it, so the real name
 * of a nicknamed player never leaves the database (PRV-001 item 1). Takes `players` or an alias of it; an empty
 * side of a left join gives null. In brackets, so `COLLATE` applies to the whole expression.
 */
export function publicNameSql(player: { name: AnyColumn; showName: AnyColumn; nickname: AnyColumn }): SQL<string> {
  return sql<string>`(CASE WHEN ${player.showName} THEN ${player.name} ELSE ${player.nickname} END)`;
}

/** The real name, for signed-in screens only (REG-008 item 6). */
export function realNameSql(player: { name: AnyColumn }): SQL<string> {
  return sql<string>`${player.name}`;
}

/** REG-008 item 7: the signed-in search (console, buffet) finds a player by the real name or the nickname. */
export function searchRealNameOrNickname(player: { name: AnyColumn; nickname: AnyColumn }, term: string): SQL {
  return or(searchName(player.name, term), searchName(player.nickname, term)) as SQL;
}

/**
 * The choice a form sent, in its stored form (REG-008 items 1, 2, 10 and 14). A shown name stores no nickname, whatever
 * was sent with it. A hidden name needs a nickname of 2 to 30 characters with no entry of the prohibited-word list (item 15), else `400`
 * `VALIDATION_ERROR` on `nickname`. Whether it is free is `assertNicknameFree`.
 */
export function readNameChoice(input: { showName?: boolean; nickname?: string | null }): NameChoice {
  if (input.showName !== false) return { showName: true, nickname: null };
  const nickname = normaliseNickname(input.nickname ?? '');
  if (nicknameProblem(nickname) !== null) throw new AppError(400, ERROR_CODES.VALIDATION_ERROR, 'nickname');
  return { showName: false, nickname };
}

/**
 * REG-008 items 2 and 10: the comparison keys of every real name and nickname in the tournament, withdrawn players
 * included, a deleted (anonymised) one not. Compared in the app with `nicknameKey` on both sides, not with `unaccent`:
 * the two fold some letters differently.
 */
export async function takenNameKeys(db: Db, tournamentId: string, exceptPlayerId?: string): Promise<Set<string>> {
  const rows = await db
    .select({ name: players.name, nickname: players.nickname })
    .from(players)
    .where(
      and(
        eq(players.tournamentId, tournamentId),
        ne(players.personalTokenHash, DELETED_TOKEN_HASH),
        exceptPlayerId === undefined ? undefined : ne(players.id, exceptPlayerId),
      ),
    );
  return new Set(rows.flatMap((r) => [r.name, r.nickname]).filter((v): v is string => v !== null).map(nicknameKey));
}

/**
 * REG-008 item 2: refuses (`409` `NICKNAME_TAKEN` on `nickname`) a nickname that is another player's nickname or real
 * name in the tournament; the refusal never says whose. `ownId` is the player being edited: their own real name never
 * clashes. The caller holds the registration lock, so no nickname can be stored between this check and the write.
 */
export async function assertNicknameFree(tx: Db, tournamentId: string, nickname: string | null, ownId?: string): Promise<void> {
  if (nickname === null) return;
  if ((await takenNameKeys(tx, tournamentId, ownId)).has(nicknameKey(nickname))) {
    throw new AppError(409, ERROR_CODES.NICKNAME_TAKEN, 'nickname');
  }
}
