import { api } from '@/lib/api';

/** What the admin can set by hand (TAB-001 item 2); `in_play` comes only from a match. */
export type ServiceStatus = 'free' | 'out_of_service';

interface TableRoute {
  ':id': {
    $patch: (args: { param: { id: string }; json: { status: ServiceStatus } }) => Promise<Response>;
  };
}
/** The tables router is typed here, like the board route (board-api.ts); the call still goes through the typed client. */
const tableRoute = () => (api.api.admin as unknown as { tables: TableRoute }).tables;

/**
 * Takes a table out of service or back (TAB-001 item 2, `PATCH /api/admin/tables/:id`). The typed client sends the
 * request id (`X-Request-ID`) and keeps it for a repeat after no answer, so the server changes the table once. The
 * server answers with the table's status after the change: back in service with a match in play gives `in_play`.
 */
export async function setTableService(id: string, status: ServiceStatus): Promise<{ id: string; status: string }> {
  const res = await tableRoute()[':id'].$patch({ param: { id }, json: { status } });
  return (await res.json()) as { id: string; status: string };
}
