import type { TFunction } from 'i18next';
import type { BoardGroup, BoardTable } from './board-api';

/** Every table's groups in the order it plays them (TAB-007 item 2): one row per table and group. */
export function groupRows(tables: readonly BoardTable[]) {
  return tables.flatMap((table) => (table.groups ?? []).map((group, index) => ({ table, group, index })));
}

/** A group's name as the admin reads it ("Skupina A"). */
export const groupText = (t: TFunction<'control-room'>, group: BoardGroup) => t('groups.name', { name: group.name });
