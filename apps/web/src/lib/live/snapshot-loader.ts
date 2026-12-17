import type { LiveTableLoader } from './client';
import type { LiveScore, LiveTableEntry } from './protocol';
import type { api as ApiClient } from '../api';

/**
 * The table snapshot route's answer as the cache entry needs it (`GET /api/public/tables/:id`, LIV-005 AC1):
 * the sequence number the data reflects and the match in play, if any.
 */
export interface SnapshotAnswer {
  seq: number;
  current: {
    matchId: string;
    sets: number[];
    points: number[];
    server: 'A' | 'B';
    setIndex: number;
    timeoutEndsAt: string | null;
  } | null;
}

/** The entry of a snapshot: `seq` as the server read it, the live score under the match id (the score event's shape). */
export function entryOf(snapshot: SnapshotAnswer): LiveTableEntry {
  const c = snapshot.current;
  const score: LiveScore | null = c
    ? {
        match: c.matchId,
        sets: [c.sets[0] ?? 0, c.sets[1] ?? 0],
        points: [c.points[0] ?? 0, c.points[1] ?? 0],
        server: c.server,
        setIndex: c.setIndex,
        timeoutEndsAt: c.timeoutEndsAt,
      }
    : null;
  return { seq: snapshot.seq, score };
}

/** The loader of the tab's live client: asks the snapshot route through the typed RPC client, with the client's abort signal. */
export function snapshotLoader(rpc: typeof ApiClient): LiveTableLoader {
  return async (tableId, signal) => {
    const res = await rpc.api.public.tables[':id'].$get({ param: { id: tableId } }, { init: { signal } });
    return entryOf((await res.json()) as SnapshotAnswer);
  };
}
