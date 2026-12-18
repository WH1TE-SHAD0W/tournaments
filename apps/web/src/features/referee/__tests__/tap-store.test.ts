import { describe, it, expect, vi } from 'vitest';
import type { PendingTap } from '../tap-queue';
import { clearStoredTaps, defaultTapStorage, readStoredTaps, tapStoreKey, writeStoredTaps, type TapStorage } from '../tap-store';

// Synthetic: the taps carry request ids only; no name, token or PIN is ever part of them.

/** A plain in-memory storage: the same three calls as localStorage. */
function memoryStorage(): TapStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

const taps: PendingTap[] = [
  { requestId: 'req-6', seq: 6, side: 'A' },
  { requestId: 'req-7', seq: 7, side: 'B' },
];

describe('SCO-013 AC1: the waiting taps are stored per match and device', () => {
  it('SCO-013 AC1: a write is read back with the version and each tap\'s request id, seq and side', () => {
    const storage = memoryStorage();
    const key = tapStoreKey('m1', 'dev-1');
    writeStoredTaps(storage, key, { version: 4, taps });
    expect(readStoredTaps(storage, key)).toEqual({ version: 4, taps });
  });

  it('SCO-013 AC1: a clear removes the stored taps, so nothing is read back', () => {
    const storage = memoryStorage();
    const key = tapStoreKey('m1', 'dev-1');
    writeStoredTaps(storage, key, { version: 4, taps });
    clearStoredTaps(storage, key);
    expect(storage.data.has(key)).toBe(false);
    expect(readStoredTaps(storage, key)).toBeNull();
  });

  it('SCO-013 AC1: a read with nothing stored, or with no taps stored, gives null', () => {
    const storage = memoryStorage();
    const key = tapStoreKey('m1', 'dev-1');
    expect(readStoredTaps(storage, key)).toBeNull();
    writeStoredTaps(storage, key, { version: 4, taps: [] });
    expect(readStoredTaps(storage, key)).toBeNull();
  });

  it('SCO-013 AC1: stored text this app did not write is ignored', () => {
    const storage = memoryStorage();
    const key = tapStoreKey('m1', 'dev-1');
    for (const raw of ['not json', '{"version":"4","taps":[]}', '{"version":4,"taps":[{"requestId":"r","seq":"1","side":"A"}]}', '{"version":4,"taps":[{"requestId":"r","seq":1,"side":"C"}]}']) {
      storage.setItem(key, raw);
      expect(readStoredTaps(storage, key)).toBeNull();
    }
  });

  it('SCO-013 AC1: each device and each match has its own key', () => {
    const keys = [tapStoreKey('m1', 'dev-1'), tapStoreKey('m1', 'dev-2'), tapStoreKey('m2', 'dev-1')];
    expect(new Set(keys).size).toBe(3);
    const storage = memoryStorage();
    writeStoredTaps(storage, keys[0], { version: 4, taps });
    expect(readStoredTaps(storage, keys[1])).toBeNull();
    expect(readStoredTaps(storage, keys[2])).toBeNull();
  });

  it('SCO-013 AC1, privacy rule 4: only the request id, seq, side and version are stored, never a name, a token or a PIN', () => {
    const storage = memoryStorage();
    const key = tapStoreKey('m1', 'dev-1');
    // A tap object with extra fields (as a caller might pass one): none of them reach storage.
    const leaky = [{ requestId: 'req-6', seq: 6, side: 'A', playerName: 'Jozef Horváth', token: 'secret-token', pin: '1234' }] as unknown as PendingTap[];
    writeStoredTaps(storage, key, { version: 4, taps: leaky });
    const raw = storage.data.get(key) ?? '';
    expect(raw).not.toContain('Jozef');
    expect(raw).not.toContain('secret-token');
    expect(raw).not.toContain('1234');
    expect(JSON.parse(raw)).toEqual({ version: 4, taps: [{ requestId: 'req-6', seq: 6, side: 'A' }] });
  });
});

describe('SCO-013 AC1: blocked or full storage never breaks the queue', () => {
  it('SCO-013 AC1: a storage that refuses a write (full or blocked) is ignored, and the write does not throw', () => {
    const storage: TapStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => undefined,
    };
    expect(() => writeStoredTaps(storage, tapStoreKey('m1', 'dev-1'), { version: 4, taps })).not.toThrow();
  });

  it('SCO-013 AC1: a storage that refuses a read or a clear gives nothing stored and does not throw', () => {
    const storage: TapStorage = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => undefined,
      removeItem: () => {
        throw new Error('SecurityError');
      },
    };
    const key = tapStoreKey('m1', 'dev-1');
    expect(readStoredTaps(storage, key)).toBeNull();
    expect(() => clearStoredTaps(storage, key)).not.toThrow();
  });

  it('SCO-013 AC1: no storage at all (null) reads nothing and writes nothing', () => {
    const key = tapStoreKey('m1', 'dev-1');
    expect(readStoredTaps(null, key)).toBeNull();
    expect(() => writeStoredTaps(null, key, { version: 4, taps })).not.toThrow();
    expect(() => clearStoredTaps(null, key)).not.toThrow();
  });

  it('SCO-013 AC1: site data that is blocked (the storage getter throws) gives no storage', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(defaultTapStorage()).toBeNull();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('SecurityError: access denied');
      },
    });
    try {
      expect(defaultTapStorage()).toBeNull();
    } finally {
      delete (globalThis as { localStorage?: unknown }).localStorage;
      vi.unstubAllGlobals();
    }
  });
});
