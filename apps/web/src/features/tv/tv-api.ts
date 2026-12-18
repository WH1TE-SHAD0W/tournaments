import type { PublicTables } from '../../../../server/src/modules/public/schemas';
import { api } from '@/lib/api';
import { recordServerDate } from './tv-clock';

/** Every table with its label, status, the match in play (full names, points, sets) and its queue. Public fields only. */
export type { PublicTables };
export type PublicTable = PublicTables['tables'][number];

/**
 * `GET /api/public/tables` (DSH-002, DSH-007): the TV reads it under `liveKeys.tables()`, so a table refresh reads it again.
 * Each answer's `Date` header sets the TV's server-clock offset (`tv-clock.ts`), read on the injected clock `now`.
 */
export async function fetchTables(signal?: AbortSignal, now: () => number = Date.now): Promise<PublicTables> {
  const sentAt = now();
  const res = await api.api.public.tables.$get({}, { init: { signal } });
  if (!res.ok) throw new Error('tables');
  recordServerDate(res.headers?.get('date'), sentAt, now());
  return (await res.json()) as PublicTables;
}
