import { useSyncExternalStore } from 'react';

/**
 * The app's one light or dark setting (PLT-012 item 5, #1709). It is read and set on `<html>` when this module loads,
 * which `main.tsx` does before the first render, and stays there: no screen sets or removes it. Dark is the default.
 */
export const THEME_STORAGE_KEY = 'rally-theme';
export type Theme = 'dark' | 'light';

const listeners = new Set<() => void>();
let current: Theme = 'dark';

function readStored(): Theme {
  try {
    return globalThis.localStorage?.getItem(THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

function apply(next: Theme) {
  current = next;
  const root = document.documentElement;
  root.classList.toggle('light', next === 'light');
  root.classList.toggle('dark', next === 'dark');
  listeners.forEach((listener) => listener());
}

/** Reads the stored choice and shows it. */
export function applyStoredTheme() {
  apply(readStored());
}

function toggle() {
  const next: Theme = current === 'light' ? 'dark' : 'light';
  try {
    globalThis.localStorage?.setItem(THEME_STORAGE_KEY, next);
  } catch {
    // private mode: the choice lasts until the page closes
  }
  apply(next);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const snapshot = () => current;

/** The setting and its switch; every component that reads it follows a change made by any other. */
export function useTheme(): { theme: Theme; toggle: () => void } {
  return { theme: useSyncExternalStore(subscribe, snapshot, snapshot), toggle };
}

// Modules that carry the toggle are also loaded without a page (tests in Node).
if (typeof document !== 'undefined') {
  applyStoredTheme();
  // A page the browser kept and brings back with Back missed the changes made meanwhile.
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) applyStoredTheme();
  });
  // A change in another tab of this browser (the console beside the TV) shows here too; `key` is null when all is cleared.
  window.addEventListener('storage', (event) => {
    if (event.key === THEME_STORAGE_KEY || event.key === null) applyStoredTheme();
  });
}
