import type { AdminPlayer } from './players-api';

/**
 * The name as the server compares it (REG-004 AC1, the same as `normalizedNameSql` in registration/service.ts):
 * surrounding spaces removed (spaces only, as Postgres `trim` does), every run of whitespace turned into one space,
 * lower case, then diacritics removed (Postgres `unaccent`). Slovak letters fold to their base letters (Č to c, ľ to l).
 *
 * Known limit: this is a JavaScript stand-in for `unaccent`. For letters and spaces outside Slovak the two can differ, so the
 * warning may show a pair the server would not match (it only warns; it never changes or blocks anything).
 */
export function normalizedName(name: string): string {
  return name
    .replace(/^ +| +$/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

/**
 * REG-004 AC3: the groups of players who share a name, ignoring case, diacritics and extra spaces, whatever their age
 * and sex. A withdrawn player does not count (he is not on the TV, the standings or the referee's list). Pending and
 * waitlisted players do count: they show up as soon as they are accepted. Groups have two or more players; the groups
 * and the players inside them keep the order of the list (the list is sorted by name).
 */
export interface SharedNameGroup {
  /** The normalized name the group shares (the key). */
  key: string;
  /** One of the names as typed, for the heading. */
  name: string;
  players: AdminPlayer[];
}

export function sharedNameGroups(players: readonly AdminPlayer[]): SharedNameGroup[] {
  const byKey = new Map<string, SharedNameGroup>();
  for (const player of players) {
    if (player.status === 'withdrawn') continue;
    const key = normalizedName(player.name);
    const group = byKey.get(key);
    if (group) group.players.push(player);
    else byKey.set(key, { key, name: player.name, players: [player] });
  }
  return [...byKey.values()].filter((group) => group.players.length >= 2);
}
