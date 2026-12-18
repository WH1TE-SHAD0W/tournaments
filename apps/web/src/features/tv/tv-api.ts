import type { PublicTables } from '../../../../server/src/modules/public/schemas';
import { api } from '@/lib/api';

/** Every table with its label, status, the match in play (full names, points, sets) and its queue. Public fields only. */
export type { PublicTables };
export type PublicTable = PublicTables['tables'][number];

/** `GET /api/public/tables` (DSH-002, DSH-007): the TV reads it under `liveKeys.tables()`, so a table refresh reads it again. */
export async function fetchTables(signal?: AbortSignal): Promise<PublicTables> {
  const res = await api.api.public.tables.$get({}, { init: { signal } });
  if (!res.ok) throw new Error('tables');
  return (await res.json()) as PublicTables;
}
