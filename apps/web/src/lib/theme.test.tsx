// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ThemeToggle } from '@/components/ThemeToggle';
import { THEME_STORAGE_KEY, applyStoredTheme } from './theme';
import './i18n';

const TO_LIGHT = 'Prepnúť na svetlý vzhľad';
const TO_DARK = 'Prepnúť na tmavý vzhľad';
const shown = () => [...document.documentElement.classList];

beforeEach(() => {
  localStorage.clear();
  applyStoredTheme();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('PLT-012 AC5: one theme for the whole app', () => {
  it('PLT-012 AC5: the stored choice is applied when the app loads, before any screen renders', async () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'light');
    document.documentElement.className = '';
    vi.resetModules();
    await import('./theme');
    expect(shown()).toEqual(['light']);
  });

  it('PLT-012 AC5: without a choice the app is dark', () => {
    expect(shown()).toEqual(['dark']);
  });

  it('PLT-012 AC5: the choice stays when the screen with the toggle goes away', () => {
    const { unmount } = render(<ThemeToggle />);
    fireEvent.click(screen.getByRole('button', { name: TO_LIGHT }));
    unmount();
    expect(shown()).toEqual(['light']);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    render(<ThemeToggle />);
    expect(screen.getByRole('button', { name: TO_DARK })).toBeTruthy();
  });

  it('PLT-012 AC5: every toggle on the page follows a change made by another one', () => {
    render(<><ThemeToggle /><ThemeToggle /></>);
    fireEvent.click(screen.getAllByRole('button', { name: TO_LIGHT })[0]!);
    expect(screen.getAllByRole('button', { name: TO_DARK })).toHaveLength(2);
  });

  it('PLT-012 AC5: a change in another tab of this browser shows here too', () => {
    render(<ThemeToggle />);
    localStorage.setItem(THEME_STORAGE_KEY, 'light');
    fireEvent(window, new StorageEvent('storage', { key: 'something-else' }));
    expect(shown()).toEqual(['dark']);
    fireEvent(window, new StorageEvent('storage', { key: THEME_STORAGE_KEY }));
    expect(shown()).toEqual(['light']);
    expect(screen.getByRole('button', { name: TO_DARK })).toBeTruthy();
  });

  it('PLT-012 AC5: a page the browser brings back with Back shows the choice made meanwhile', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'light');
    fireEvent(window, new PageTransitionEvent('pageshow', { persisted: false }));
    expect(shown()).toEqual(['dark']);
    fireEvent(window, new PageTransitionEvent('pageshow', { persisted: true }));
    expect(shown()).toEqual(['light']);
  });

  it('PLT-012 AC5: with a blocked storage the toggle still switches there and back', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    render(<ThemeToggle />);
    fireEvent.click(screen.getByRole('button', { name: TO_LIGHT }));
    expect(shown()).toEqual(['light']);
    fireEvent.click(screen.getByRole('button', { name: TO_DARK }));
    expect(shown()).toEqual(['dark']);
  });
});
