import { describe, it, expect, beforeEach, vi } from 'vitest';
import { getDeviceId } from './device';

describe('SCO-001 / LIV-003: Stable Device ID', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', {
      store: {} as Record<string, string>,
      getItem(key: string) {
        return (this as unknown as { store: Record<string, string> }).store[key] ?? null;
      },
      setItem(key: string, value: string) {
        (this as unknown as { store: Record<string, string> }).store[key] = value;
      },
      clear() {
        (this as unknown as { store: Record<string, string> }).store = {};
      }
    });
    vi.stubGlobal('crypto', {
      randomUUID: () => 'mock-device-uuid-1234'
    });
  });

  it('LIV-003 AC1 / SCO-001: generates a new device ID and stores it in localStorage when none exists', () => {
    const deviceId = getDeviceId();
    expect(deviceId).toBe('mock-device-uuid-1234');
    expect(localStorage.getItem('tournaments:device_id')).toBe('mock-device-uuid-1234');
  });

  it('SCO-001: reuses existing device ID from localStorage across calls', () => {
    localStorage.setItem('tournaments:device_id', 'existing-device-uuid-5678');
    const deviceId = getDeviceId();
    expect(deviceId).toBe('existing-device-uuid-5678');
  });
});
