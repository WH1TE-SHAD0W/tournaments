import type { PendingTap } from './tap-queue';

/**
 * The taps that wait for the server, kept per match and device so they survive a reload (SCO-013 AC1). Only what the
 * replay needs is stored: each tap's request id, sequence number and side, and the match version they were made on.
 * No names, tokens or PIN (privacy rule 4). Pure apart from the storage it is given; every call tolerates storage that
 * is missing, full or blocked, because the queue still works in memory.
 */

export type TapStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> & Partial<Pick<Storage, 'key' | 'length'>>;

export interface StoredTaps {
  version: number;
  taps: PendingTap[];
}

const PREFIX = 'tournaments:referee:taps:';

/** The storage key of one match on one device. */
export function tapStoreKey(matchId: string, deviceId: string): string {
  return `${PREFIX}${deviceId}:${matchId}`;
}

/** The browser's localStorage, or null when site data is blocked or missing. */
export function defaultTapStorage(): TapStorage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function isTap(value: unknown): value is PendingTap {
  if (typeof value !== 'object' || value === null) return false;
  const tap = value as Record<string, unknown>;
  return typeof tap.requestId === 'string' && Number.isInteger(tap.seq) && (tap.side === 'A' || tap.side === 'B');
}

/** The stored taps of a match, or null when there are none or the stored text is not one this app wrote. */
export function readStoredTaps(storage: TapStorage | null, key: string): StoredTaps | null {
  if (storage === null) return null;
  let raw: string | null;
  try {
    raw = storage.getItem(key);
  } catch {
    return null;
  }
  if (raw === null) return null;
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    if (!Number.isInteger(value.version) || !Array.isArray(value.taps) || !value.taps.every(isTap)) return null;
    return value.taps.length > 0 ? { version: value.version as number, taps: value.taps } : null;
  } catch {
    return null;
  }
}

/** Stores the waiting taps with the version they were made on. Storage that refuses the write is ignored. */
export function writeStoredTaps(storage: TapStorage | null, key: string, stored: StoredTaps): void {
  if (storage === null) return;
  try {
    storage.setItem(key, JSON.stringify({ version: stored.version, taps: stored.taps.map((tap) => ({ requestId: tap.requestId, seq: tap.seq, side: tap.side })) }));
  } catch {
    // Quota or a blocked store: the queue keeps working in memory; only a reload loses these taps.
  }
}

/** Removes the stored taps of a match: when it finishes, or when its queue is dropped. */
export function clearStoredTaps(storage: TapStorage | null, key: string): void {
  if (storage === null) return;
  try {
    storage.removeItem(key);
  } catch {
    // Nothing stored that could be removed.
  }
}

/** The stored-tap keys of this device, with their match ids (SCO-013 items 5 and 6). Storage that refuses is empty. */
export function storedTapKeys(storage: TapStorage | null, deviceId: string): Array<{ key: string; matchId: string }> {
  if (storage === null || typeof (storage as Partial<Storage>).key !== 'function' || typeof (storage as Partial<Storage>).length !== 'number') return [];
  const store = storage as Storage;
  const prefix = `${PREFIX}${deviceId}:`;
  const found: Array<{ key: string; matchId: string }> = [];
  try {
    for (let i = 0; i < store.length; i += 1) {
      const key = store.key(i);
      if (key !== null && key.startsWith(prefix)) found.push({ key, matchId: key.slice(prefix.length) });
    }
  } catch {
    return [];
  }
  return found;
}
