import { api } from '@/lib/api';
import { adminKey } from '../admin/admin-api';
import type { TableRow } from './tables-model';

/** Cache key of the tables: it starts with `admin`, so a sign-out drops it with the rest (see admin-api.ts). */
export const tablesKey = adminKey('tables');

/**
 * The tables router is mounted under `/api/admin/tables` but is not chained into the typed client's type (the same as
 * the divisions router, see divisions-api.ts), so its calls are typed here. They still go through the typed client, so
 * every mutation carries the request id the client makes (PLT-001 AC2): the same body after no answer keeps its id.
 */
interface TablesRoute {
  $get: () => Promise<Response>;
  $post: (args: { json: { label: string } }) => Promise<Response>;
  ':id': {
    $patch: (args: { param: { id: string }; json: { label: string } }) => Promise<Response>;
    $delete: (args: { param: { id: string } }) => Promise<Response>;
  };
}
const tableRoutes = (api.api.admin as unknown as { tables: TablesRoute }).tables;

/** Reads the tables of the event (TAB-001 item 1). */
export async function fetchTables(): Promise<TableRow[]> {
  const res = await tableRoutes.$get();
  const body = (await res.json()) as unknown;
  return Array.isArray(body) ? (body as TableRow[]) : [];
}

/** Adds one table with this label (TAB-001 item 1); the server makes the id and refuses an eleventh table. */
export async function createTable(label: string): Promise<TableRow> {
  const res = await tableRoutes.$post({ json: { label } });
  return (await res.json()) as unknown as TableRow;
}

/** Renames one table (TAB-001 item 1). Only the label is sent; the status is not this screen's to change. */
export async function renameTable(id: string, label: string): Promise<TableRow> {
  const res = await tableRoutes[':id'].$patch({ param: { id }, json: { label } });
  return (await res.json()) as unknown as TableRow;
}

/** Removes one table. The server refuses it at 4 tables or fewer, and when a match is waiting or playing on it. */
export async function deleteTable(id: string): Promise<void> {
  await tableRoutes[':id'].$delete({ param: { id } });
}
