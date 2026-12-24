import type { AdminDivision } from '../divisions/divisions-model';
import { placeByRange } from '../divisions/timeline-model';
import { hasAttendance, type AdminPlayer } from './players-api';

/** ADM-003 item 8: every player, the ones in no category, or the ones in a started category without a group. */
export type PlacementFilter = '' | 'noDivision' | 'noGroup';

export interface Unplaced {
  /** Present and counted in no category: the divisions screen's "Nepriradení" (DIV-012 item 2). */
  noDivision: ReadonlySet<string>;
  /** In a category whose groups exist and whose playoff has not begun, but in none of its groups; present or not. */
  noGroup: ReadonlySet<string>;
}

/** ADM-003 item 8: who still needs a place, over all of the tournament's players and by the rule the start uses. */
export function unplacedPlayers(divisions: readonly AdminDivision[], players: readonly AdminPlayer[]): Unplaced {
  const active = players.filter(hasAttendance);
  const placed = placeByRange(divisions, active.map((player) => ({ ...player, arrived: Boolean(player.arrivedAt) })));
  const grouped = new Set(divisions.filter((division) => division.stage === 'started' || division.stage === 'group_stage').map((division) => division.id));
  return {
    noDivision: new Set(active.filter((player) => player.arrivedAt && placed.get(player.id) === null).map((player) => player.id)),
    noGroup: new Set(active.filter((player) => player.divisionId !== null && grouped.has(player.divisionId) && player.inGroup !== true).map((player) => player.id)),
  };
}
