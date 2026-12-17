const DEVICE_ID_KEY = 'tournaments:device_id';

// Used when the browser's storage is missing, blocked or full: one id for this page load.
let memoryDeviceId: string | null = null;

function newId(): string {
  return globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : 'fallback-uuid';
}

/**
 * Gets or creates a stable device ID stored in localStorage.
 * Required for referee identification and tap sequencing (LIV-003, SCO-001).
 * Never throws: with no usable storage the id lives in memory for this page load.
 */
export function getDeviceId(): string {
  try {
    // `typeof localStorage` itself throws when site data is blocked, so it stays inside the try.
    if (typeof globalThis.localStorage === 'undefined') {
      return 'ssr-device-id';
    }
    let deviceId = globalThis.localStorage.getItem(DEVICE_ID_KEY);
    if (!deviceId) {
      deviceId = newId();
      globalThis.localStorage.setItem(DEVICE_ID_KEY, deviceId);
    }
    return deviceId;
  } catch {
    memoryDeviceId ??= newId();
    return memoryDeviceId;
  }
}
