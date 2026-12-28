import { normalizedName } from '../players/shared-names-model';
import type { DetectionGroup, DetectionPlayer } from './detection-api';

/** DET-006 item 2: the five groups, in the order the screen lists them. */
export const GROUPS: readonly DetectionGroup[] = ['to_check', 'confirmed', 'rejected', 'none', 'waiting'];

/** DET-006 item 9: "Označení" (the default), each group, or everybody. */
export type DetectionFilter = 'marked' | 'all' | DetectionGroup;
/** DET-006 item 4: only active or only inactive licences. */
export type LicenceFilter = '' | 'active' | 'inactive';
export type LicenceSort = 'asc' | 'desc' | null;

/** The players the players list flags: red (found, not decided) or orange (state "SSTZ"), DET-007 items 1 and 2. */
export const isMarked = (player: DetectionPlayer) => player.flag !== null || player.memberState === 'sstz';

/**
 * DET-006 items 4 and 9: the rows on screen. A search looks through all players whatever the filter (diacritics and case
 * ignored, I18N-006); without one the filter applies. The licence filter applies in both.
 */
export function shownPlayers(
  players: readonly DetectionPlayer[],
  { search, filter, licence }: { search: string; filter: DetectionFilter; licence: LicenceFilter },
): DetectionPlayer[] {
  const wanted = normalizedName(search);
  return players.filter((player) => {
    if (licence && player.licence.status !== licence) return false;
    if (wanted) return normalizedName(player.name).includes(wanted);
    if (filter === 'all') return true;
    if (filter === 'marked') return isMarked(player);
    return player.group === filter;
  });
}

const LICENCE_ORDER = { active: 0, inactive: 1, unknown: 2, several: 3, none: 4 } as const;

/**
 * The rows of one group: the unclear ones first in "Na kontrolu" (item 2), or by the "Licencia" column once its header
 * was tapped (item 4). Equal rows keep the server's order, the name in Slovak order.
 */
export function sortGroup(players: readonly DetectionPlayer[], group: DetectionGroup, sort: LicenceSort): DetectionPlayer[] {
  const rows = [...players];
  if (sort) {
    const direction = sort === 'asc' ? 1 : -1;
    return rows.sort(
      (a, b) =>
        direction * (LICENCE_ORDER[a.licence.status] - LICENCE_ORDER[b.licence.status] || (a.licence.until ?? '').localeCompare(b.licence.until ?? '')),
    );
  }
  if (group !== 'to_check') return rows;
  return rows.sort((a, b) => Number(b.clarity === 'unclear') - Number(a.clarity === 'unclear'));
}

/** DET-007: the red flags the players list shows, still waiting for a person (DIV-015's line on the SSTZ pool). */
export const waitingForCheck = (players: readonly DetectionPlayer[]) => players.filter((p) => p.flag !== null && p.memberState !== 'sstz').length;
