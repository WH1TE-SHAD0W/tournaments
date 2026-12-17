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

  it('SCO-003 AC2: without randomUUID, crypto.getRandomValues gives a random id, and two phones differ', () => {
    let n = 0;
    vi.stubGlobal('crypto', { getRandomValues: (a: Uint8Array) => a.fill(++n) });
    const first = getDeviceId();
    localStorage.clear();
    const second = getDeviceId();
    expect(first).toMatch(/^[0-9a-f]{32}$/);
    expect(second).not.toBe(first);
  });

  it('SCO-003 AC2: with no crypto at all, a random id from Math.random and the time is used, never a shared text', () => {
    vi.stubGlobal('crypto', undefined);
    const first = getDeviceId();
    localStorage.clear();
    const second = getDeviceId();
    expect(first).not.toBe('fallback-uuid');
    expect(second).not.toBe(first);
  });

  it('SCO-003 AC2: a stored legacy "fallback-uuid" is replaced; any other stored id is kept', () => {
    localStorage.setItem('tournaments:device_id', 'fallback-uuid');
    expect(getDeviceId()).toBe('mock-device-uuid-1234');
    expect(localStorage.getItem('tournaments:device_id')).toBe('mock-device-uuid-1234');
    localStorage.setItem('tournaments:device_id', 'kept-device-id');
    expect(getDeviceId()).toBe('kept-device-id');
  });

  it('SCO-003 AC2: without localStorage the id is made once and kept in memory, never a shared text', async () => {
    vi.stubGlobal('localStorage', undefined);
    const first = getDeviceId();
    expect(first).toBe('mock-device-uuid-1234');
    expect(first).not.toBe('ssr-device-id');
    vi.stubGlobal('crypto', { randomUUID: () => 'another-uuid' });
    expect(getDeviceId()).toBe(first);
  });
});
