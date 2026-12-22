import type { StoredBlob } from '../../lib/blob-store.js';

/** SPN-005 item 4: a tournament's 24 logos are normally far below this; one stored logo is at most a few MB. */
export const LOGO_CACHE_MAX_BYTES = 32 * 1024 * 1024;

/**
 * SPN-005 item 4: the logos this server has read, by storage key. A key holds its image's hash, so an entry is never
 * stale. The least recently used go first when the total passes `maxBytes`. Viewers who ask for the same logo at the
 * same time share one read, and a read that fails or finds nothing is not kept.
 */
export function createLogoCache(maxBytes = LOGO_CACHE_MAX_BYTES) {
  const kept = new Map<string, StoredBlob>();
  const reading = new Map<string, Promise<StoredBlob | null>>();
  let total = 0;

  function keep(key: string, blob: StoredBlob) {
    if (blob.body.byteLength > maxBytes) return;
    kept.set(key, blob);
    total += blob.body.byteLength;
    for (const [oldest, { body }] of kept) {
      if (total <= maxBytes) break;
      kept.delete(oldest);
      total -= body.byteLength;
    }
  }

  return async function read(key: string, load: () => Promise<StoredBlob | null>): Promise<StoredBlob | null> {
    const hit = kept.get(key);
    if (hit) {
      // Most recently used: last in the map's insertion order.
      kept.delete(key);
      kept.set(key, hit);
      return hit;
    }
    let pending = reading.get(key);
    if (!pending) {
      pending = load()
        .then((blob) => {
          if (blob) keep(key, blob);
          return blob;
        })
        .finally(() => reading.delete(key));
      reading.set(key, pending);
    }
    return pending;
  };
}
