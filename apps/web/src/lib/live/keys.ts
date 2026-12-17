import type { QueryKey } from '@tanstack/react-query';
import type { LiveRefreshEvent } from './protocol';

/**
 * The one place that says which TanStack Query keys the live events keep fresh. Screens build their
 * queries with these keys and nothing else; the events then update or invalidate them.
 *
 * - `table(id)`: a `LiveTableEntry`, written by score events and reloaded through the loader.
 * - `tables()`: the list of tables.
 * - `standings(divisionId?)`: group standings; `standings()` is the prefix of every division's.
 * - `bracket(divisionId?)`: the playoff bracket; same prefix rule.
 */
export const liveKeys = {
  all: ['live'] as const,
  tables: (): QueryKey => ['live', 'tables'],
  table: (tableId: string): QueryKey => ['live', 'table', tableId],
  standings: (divisionId?: string): QueryKey =>
    divisionId === undefined ? ['live', 'standings'] : ['live', 'standings', divisionId],
  bracket: (divisionId?: string): QueryKey =>
    divisionId === undefined ? ['live', 'bracket'] : ['live', 'bracket', divisionId],
};

export interface RefreshTargets {
  /** Reload the table's entry through the loader. */
  reloadTable: boolean;
  /** Query keys to invalidate (every query under the prefix). */
  invalidate: QueryKey[];
}

/** What a `refresh` event names, in terms of query keys (LIV-002 item 2). */
export function refreshTargets(event: Pick<LiveRefreshEvent, 'what'>): RefreshTargets {
  switch (event.what) {
    case 'match':
    case 'queue':
      return { reloadTable: true, invalidate: [] };
    case 'table':
      return { reloadTable: true, invalidate: [liveKeys.tables()] };
    case 'standings':
      return { reloadTable: false, invalidate: [liveKeys.standings()] };
    case 'bracket':
      return { reloadTable: false, invalidate: [liveKeys.bracket()] };
    case 'stage':
      return {
        reloadTable: true,
        invalidate: [liveKeys.tables(), liveKeys.standings(), liveKeys.bracket()],
      };
  }
}

/** What a gap, a resync or a new connection may have left old: the keys that are not one table's entry. */
export const SHARED_KEYS: readonly QueryKey[] = [liveKeys.tables(), liveKeys.standings(), liveKeys.bracket()];
