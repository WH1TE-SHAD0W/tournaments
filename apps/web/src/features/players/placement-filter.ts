import { poolOfState } from '@tournaments/rules';
import type { AdminDivision } from '../divisions/divisions-model';
import { placeByRange } from '../divisions/timeline-model';
import { hasAttendance, memberStateOf, type AdminPlayer } from './players-api';

/** ADM-003 item 8: every player, the ones in no category, or the ones in a started category without a group. */
export type PlacementFilter = '' | 'noDivision' | 'noGroup';

export interface Unplaced {
  /** Present and counted in no category: the divisions screen's "Nepriradení" (DIV-012 item 2). */
  noDivision: ReadonlySet<string>;
  /** In a category whose groups exist and whose playoff has not begun, but in none of its groups; present or not. */
  noGroup: ReadonlySet<string>;
}

/** The divisions answer carries each category's pool (DIV-015 item 1); absent means the normal one. */
type PooledDivision = AdminDivision & { pool?: 'regular' | 'sstz' };

/**
 * ADM-003 item 8: who still needs a place, over all of the tournament's players and by the rule the start uses: each pool of
 * players on its own (DIV-015 item 3), so an SSTZ player without an SSTZ category is in none (item 6).
 */
export function unplacedPlayers(divisions: readonly PooledDivision[], players: readonly AdminPlayer[]): Unplaced {
  const active = players.filter(hasAttendance);
  const placed = new Map(
    (['regular', 'sstz'] as const).flatMap((pool) => [
      ...placeByRange(
        divisions.filter((division) => (division.pool ?? 'regular') === pool),
        active.filter((player) => poolOfState(memberStateOf(player)) === pool).map((player) => ({ ...player, pool, arrived: Boolean(player.arrivedAt) })),
      ),
    ]),
  );
  const grouped = new Set(divisions.filter((division) => division.stage === 'started' || division.stage === 'group_stage').map((division) => division.id));
  return {
    noDivision: new Set(active.filter((player) => player.arrivedAt && placed.get(player.id) === null).map((player) => player.id)),
    noGroup: new Set(active.filter((player) => player.divisionId !== null && grouped.has(player.divisionId) && player.inGroup !== true).map((player) => player.id)),
  };
}
