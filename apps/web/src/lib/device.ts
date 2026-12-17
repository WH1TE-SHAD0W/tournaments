const DEVICE_ID_KEY = 'tournaments:device_id';

/** The old fixed fallback that made two phones look like one device; a stored copy is replaced. */
const LEGACY_FALLBACK_ID = 'fallback-uuid';

/**
 * A new random device id: `crypto.randomUUID`, else `crypto.getRandomValues`, else (neither exists)
 * a random id from `Math.random` and the time, which is still better than one shared by every phone.
 */
function generateDeviceId(): string {
  const c = globalThis.crypto;
  if (c?.randomUUID) {
    return c.randomUUID();
  }
  if (c?.getRandomValues) {
    const bytes = c.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`;
}

/** Without localStorage the id lives in memory for the page's lifetime, so phones never share one text. */
let memoryDeviceId: string | undefined;

/**
 * Gets or creates a stable device ID stored in localStorage.
 * Required for referee identification and tap sequencing (LIV-003, SCO-001).
 * Never throws: with no usable storage (missing, blocked or refusing) the id lives in memory for this page load.
 */
export function getDeviceId(): string {
  try {
    // `typeof localStorage` itself throws when site data is blocked, so it stays inside the try.
    if (typeof globalThis.localStorage === 'undefined') {
      memoryDeviceId ??= generateDeviceId();
      return memoryDeviceId;
    }

    let deviceId = globalThis.localStorage.getItem(DEVICE_ID_KEY);
    if (!deviceId || deviceId === LEGACY_FALLBACK_ID) {
      deviceId = generateDeviceId();
      globalThis.localStorage.setItem(DEVICE_ID_KEY, deviceId);
    }
    return deviceId;
  } catch {
    memoryDeviceId ??= generateDeviceId();
    return memoryDeviceId;
  }
}
