const DEVICE_ID_KEY = 'tournaments:device_id';

/**
 * Gets or creates a stable device ID stored in localStorage.
 * Required for referee identification and tap sequencing (LIV-003, SCO-001).
 */
export function getDeviceId(): string {
  if (typeof globalThis.localStorage === 'undefined') {
    return 'ssr-device-id';
  }

  let deviceId = globalThis.localStorage.getItem(DEVICE_ID_KEY);
  if (!deviceId) {
    deviceId = globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : 'fallback-uuid';
    globalThis.localStorage.setItem(DEVICE_ID_KEY, deviceId);
  }
  return deviceId;
}
