import { api } from '@/lib/api';
import { adminKey } from '../admin/admin-api';
import type { TableRow } from './tables-model';

/** Cache key of the tables: it starts with `admin`, so a sign-out drops it with the rest (see admin-api.ts). */
export const tablesKey = adminKey('tables');

/**
 * The tables router is mounted under `/api/admin/tables` but is not chained into the typed client's type (the same as
 * the divisions router, see divisions-api.ts), so its calls are typed here. They still go through the typed client.
 * The request id is owned by the panel: it is sent as `X-Request-ID`, and the client uses it as it is given.
 */
interface RequestOptions {
  headers: Record<string, string>;
}
interface TablesRoute {
  $get: () => Promise<Response>;
  $post: (args: { json: { label: string } }, options: RequestOptions) => Promise<Response>;
  ':id': {
    $patch: (args: { param: { id: string }; json: { label: string } }, options: RequestOptions) => Promise<Response>;
    $delete: (args: { param: { id: string } }, options: RequestOptions) => Promise<Response>;
  };
}
const tableRoutes = (api.api.admin as unknown as { tables: TablesRoute }).tables;

const withRequestId = (requestId: string): RequestOptions => ({ headers: { 'X-Request-ID': requestId } });

/** Reads the tables of the event (TAB-001 item 1). */
export async function fetchTables(): Promise<TableRow[]> {
  const res = await tableRoutes.$get();
  const body = (await res.json()) as unknown;
  return Array.isArray(body) ? (body as TableRow[]) : [];
}

/** Adds one table with this label (TAB-001 item 1); the server makes the id and refuses an eleventh table. */
export async function createTable(label: string, requestId: string): Promise<TableRow> {
  const res = await tableRoutes.$post({ json: { label } }, withRequestId(requestId));
  return (await res.json()) as unknown as TableRow;
}

/** Renames one table (TAB-001 item 1). Only the label is sent; the status is not this screen's to change. */
export async function renameTable(id: string, label: string, requestId: string): Promise<TableRow> {
  const res = await tableRoutes[':id'].$patch({ param: { id }, json: { label } }, withRequestId(requestId));
  return (await res.json()) as unknown as TableRow;
}

/** Removes one table. The server refuses it at 4 tables or fewer, and when a match is waiting or playing on it. */
export async function deleteTable(id: string, requestId: string): Promise<void> {
  await tableRoutes[':id'].$delete({ param: { id } }, withRequestId(requestId));
}
