import { hasAttendance, VERIFICATIONS, type AdminPlayer } from './players-api';

/** ADM-003 item 7: the columns the list can be sorted by. */
export type SortKey = 'name' | 'age' | 'sex' | 'status' | 'source' | 'division' | 'phase' | 'registered' | 'arrived' | 'verification';
export interface PlayersSort {
  key: SortKey;
  dir: 'asc' | 'desc';
}

/** ADM-003 item 1: the order until another one is picked. */
export const DEFAULT_SORT: PlayersSort = { key: 'name', dir: 'asc' };

/** A tap on a header: ascending first, descending on the next tap of the same column. */
export const nextSort = (sort: PlayersSort, key: SortKey): PlayersSort => ({ key, dir: sort.key === key && sort.dir === 'asc' ? 'desc' : 'asc' });

/** The Slovak words a cell shows, for the columns that sort by them; `null` for an empty cell. */
export interface SortWords {
  sex: (player: AdminPlayer) => string | null;
  status: (player: AdminPlayer) => string | null;
  source: (player: AdminPlayer) => string | null;
  division: (player: AdminPlayer) => string | null;
}

const collator = new Intl.Collator('sk');

/**
 * ADM-003 item 7: a sorted copy. Equal values follow by name (ascending in both directions), and empty values come last
 * in both directions. Names and words compare by Slovak collation (I18N-005).
 */
export function sortPlayers(players: readonly AdminPlayer[], { key, dir }: PlayersSort, words: SortWords): AdminPlayer[] {
  const sign = dir === 'asc' ? 1 : -1;
  const value = (player: AdminPlayer): string | number | null => {
    if (key === 'name') return player.name;
    if (key === 'age') return player.age;
    if (key === 'phase') return player.phase ?? 1;
    // ADM-003 item 10: by the time itself, not by the text the cell shows.
    if (key === 'registered') return player.createdAt ? Date.parse(player.createdAt) : null;
    // A row with no attendance button (ADM-021 item 3) has an empty cell, whatever time is stored.
    if (key === 'arrived') return hasAttendance(player) && player.arrivedAt ? Date.parse(player.arrivedAt) : null;
    // DET-007 item 7: the column sorts in the order of its table, not by its words.
    if (key === 'verification') return player.detection ? VERIFICATIONS.indexOf(player.detection.verification) : null;
    return words[key](player);
  };
  return [...players].sort((a, b) => {
    const x = value(a);
    const y = value(b);
    let order = 0;
    if (x === null || y === null) {
      if (x !== y) return x === null ? 1 : -1;
    } else {
      order = typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(String(x), String(y));
    }
    return order !== 0 ? sign * order : collator.compare(a.name, b.name);
  });
}
