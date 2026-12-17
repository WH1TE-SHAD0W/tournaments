// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  getHandedOverPersonalToken,
  getStoredPersonalLink,
  handOverPersonalToken,
  isPersonalLinkStored,
  storePersonalLink,
} from './personal-link';
import { getDeviceId } from './device';


const blocked = () => {
  // What a browser with site data blocked does: even reading `localStorage` throws.
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw new DOMException('The operation is insecure.', 'SecurityError');
    },
  });
};

describe('REG-003 AC1: the personal link survives a browser that cannot store data', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete (globalThis as Record<string, unknown>).localStorage;
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: window.localStorage });
  });

  it('REG-003 AC1: with the storage missing nothing throws and the link is reported as not stored', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(storePersonalLink('tok_missing_1')).toBe('/player?token=tok_missing_1');
    expect(getStoredPersonalLink()).toBeNull();
    expect(isPersonalLinkStored('tok_missing_1')).toBe(false);
  });

  it('REG-003 AC1: with site data blocked (reading localStorage throws) nothing throws', () => {
    blocked();
    expect(() => storePersonalLink('tok_blocked_1')).not.toThrow();
    expect(getStoredPersonalLink()).toBeNull();
    expect(isPersonalLinkStored('tok_blocked_1')).toBe(false);
    expect(typeof getDeviceId()).toBe('string');
  });

  it('REG-003 AC1: a storage that throws on write does not break and is reported as not stored', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      },
      removeItem: () => {},
    });
    expect(storePersonalLink('tok_full_1')).toBe('/player?token=tok_full_1');
    expect(isPersonalLinkStored('tok_full_1')).toBe(false);
  });

  it('REG-003 AC1: a storage that silently refuses writes keeps the old link, which is not the new one', () => {
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => (key === 'rally_player_link' ? '/player?token=tok_previous_registrant' : null),
      setItem: () => {},
      removeItem: () => {},
    });
    storePersonalLink('tok_new_1');
    expect(isPersonalLinkStored('tok_new_1')).toBe(false);
    expect(getStoredPersonalLink()).toBe('/player?token=tok_previous_registrant');
  });

  it('REG-003 AC1: the token is handed over in memory, as a bare token and never as an address', () => {
    handOverPersonalToken('/player?token=tok_hand_1');
    expect(getHandedOverPersonalToken()).toBe('tok_hand_1');
  });

  it('SCO-001: the device id still works when the storage throws', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new DOMException('denied', 'SecurityError');
      },
      setItem: () => {},
    });
    const first = getDeviceId();
    expect(first.length).toBeGreaterThan(0);
    expect(getDeviceId()).toBe(first);
  });

  it('SCO-001: a storage that refuses writes still gives one id for the page, and a stored id is kept over reloads', () => {
    const refusing = {
      getItem: () => null,
      setItem: () => {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      },
    };
    vi.stubGlobal('localStorage', refusing);
    const first = getDeviceId();
    expect(getDeviceId()).toBe(first);
    expect(first).not.toBe('fallback-uuid');

    // Where storage works the id is the stored one on every call (the same phone after a reload).
    vi.stubGlobal('localStorage', { getItem: () => 'stored-device-id-not-real', setItem: () => {} });
    expect(getDeviceId()).toBe('stored-device-id-not-real');
  });
});
