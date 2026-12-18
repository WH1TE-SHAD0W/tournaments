// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import {
  buildPersonalLink,
  clearStoredPersonalLink,
  extractTokenFromPersonalLink,
  getStoredPersonalLink,
  getStoredPersonalToken,
  LEGACY_PLAYER_TOKEN_KEY,
  PERSONAL_LINK_STORAGE_KEY,
  resolvePersonalLink,
  storePersonalLink,
  useStoredPersonalLink,
} from './personal-link';

describe('REG-003 AC1: personal link browser storage helpers', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('REG-003 AC1: stores the personal link /player?token=<token> in localStorage from a raw token', () => {
    const saved = storePersonalLink('abc123def456');
    expect(saved).toBe('/player?token=abc123def456');
    expect(localStorage.getItem(PERSONAL_LINK_STORAGE_KEY)).toBe('/player?token=abc123def456');
    expect(getStoredPersonalLink()).toBe('/player?token=abc123def456');
    expect(getStoredPersonalToken()).toBe('abc123def456');
  });

  it('REG-003 AC1: normalizes relative or full /player?token=... URLs when storing and reading', () => {
    const saved = storePersonalLink('https://rally.example.test/player?token=tok_987');
    expect(saved).toBe('/player?token=tok_987');
    expect(localStorage.getItem(PERSONAL_LINK_STORAGE_KEY)).toBe('/player?token=tok_987');
    expect(getStoredPersonalToken()).toBe('tok_987');
  });

  it('REG-003 AC1: rejects non-player paths and malformed inputs', () => {
    expect(extractTokenFromPersonalLink('/admin?token=abc')).toBeNull();
    expect(extractTokenFromPersonalLink('javascript:alert(1)')).toBeNull();
    expect(extractTokenFromPersonalLink('   ')).toBeNull();
    expect(storePersonalLink('/other?token=abc')).toBeNull();
    expect(localStorage.getItem(PERSONAL_LINK_STORAGE_KEY)).toBeNull();
  });

  it('REG-003 AC1: falls back to legacy rally_player_token key if rally_player_link is absent', () => {
    localStorage.setItem(LEGACY_PLAYER_TOKEN_KEY, 'legacy_tok_42');
    expect(getStoredPersonalLink()).toBe('/player?token=legacy_tok_42');
    expect(getStoredPersonalToken()).toBe('legacy_tok_42');
  });

  it('REG-003 AC1: resolvePersonalLink prefers explicit token and falls back to stored link', () => {
    storePersonalLink('stored_tok');
    expect(resolvePersonalLink(undefined)).toBe('/player?token=stored_tok');
    expect(resolvePersonalLink('explicit_tok')).toBe('/player?token=explicit_tok');
    clearStoredPersonalLink();
    expect(resolvePersonalLink(undefined)).toBeNull();
  });

  it('REG-003 AC1: handles localStorage errors and SSR gracefully', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });

    expect(getStoredPersonalLink()).toBeNull();
    expect(storePersonalLink('tok_123')).toBe('/player?token=tok_123');
    expect(buildPersonalLink('tok_123')).toBe('/player?token=tok_123');
  });

  it('REG-003 AC1: useStoredPersonalLink reacts to saves, storage events, and clears', () => {
    const { result } = renderHook(() => useStoredPersonalLink());
    expect(result.current.personalLink).toBeNull();
    expect(result.current.token).toBeNull();

    act(() => {
      result.current.savePersonalLink('hook_tok_1');
    });
    expect(result.current.personalLink).toBe('/player?token=hook_tok_1');
    expect(result.current.token).toBe('hook_tok_1');

    act(() => {
      localStorage.setItem(PERSONAL_LINK_STORAGE_KEY, '/player?token=hook_tok_2');
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: PERSONAL_LINK_STORAGE_KEY,
          newValue: '/player?token=hook_tok_2',
        }),
      );
    });
    expect(result.current.personalLink).toBe('/player?token=hook_tok_2');
    expect(result.current.token).toBe('hook_tok_2');

    act(() => {
      result.current.clearPersonalLink();
    });
    expect(result.current.personalLink).toBeNull();
    expect(result.current.token).toBeNull();
  });
});

describe('REG-003 AC1, AC5: the personal link belongs to its tournament (#1030)', () => {
  beforeEach(() => {
    localStorage.clear();
  });
  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('REG-003 AC1: under /t/<id>/ the link is /t/<id>/player?token=<token> and is kept for that tournament', () => {
    window.history.replaceState(null, '', '/t/t1/register');
    expect(storePersonalLink('tok_synthetic_a')).toBe('/t/t1/player?token=tok_synthetic_a');
    expect(localStorage.getItem(`${PERSONAL_LINK_STORAGE_KEY}:t1`)).toBe('/t/t1/player?token=tok_synthetic_a');
    expect(getStoredPersonalLink()).toBe('/t/t1/player?token=tok_synthetic_a');
    expect(extractTokenFromPersonalLink('https://rally.example.test/t/t1/player?token=tok_synthetic_a')).toBe('tok_synthetic_a');
    expect(extractTokenFromPersonalLink('/t/t1/tables?token=tok_synthetic_a')).toBeNull();
  });

  it("REG-003 AC5: another tournament's site never reads, uses or clears the link of the first", () => {
    window.history.replaceState(null, '', '/t/t1/register');
    storePersonalLink('tok_synthetic_a');
    window.history.replaceState(null, '', '/t/t2/player-view');
    expect(getStoredPersonalToken()).toBeNull();
    storePersonalLink('tok_synthetic_b');
    clearStoredPersonalLink();
    expect(getStoredPersonalToken()).toBeNull();
    window.history.replaceState(null, '', '/t/t1/player-view');
    expect(getStoredPersonalLink()).toBe('/t/t1/player?token=tok_synthetic_a');
  });

  it('REG-003 AC1: a link stored before #1030 (no tournament in it) is read under the tournament site and taken over', () => {
    localStorage.setItem(PERSONAL_LINK_STORAGE_KEY, '/player?token=tok_synthetic_old');
    window.history.replaceState(null, '', '/t/t1/player-view');
    expect(getStoredPersonalLink()).toBe('/t/t1/player?token=tok_synthetic_old');
    clearStoredPersonalLink();
    expect(localStorage.getItem(PERSONAL_LINK_STORAGE_KEY)).toBeNull();
  });
});
