import { useCallback, useEffect, useState } from 'react';

/** Where the choice of the light or dark theme is kept (PLT-012 items 1 and 4). Dark is the default. */
export const THEME_STORAGE_KEY = 'rally-theme';
export type Theme = 'dark' | 'light';

function readStored(): Theme {
  try {
    return globalThis.localStorage?.getItem(THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

/** Dark or light, kept in `localStorage` and set as a class on `<html>` so the whole page follows. */
export function useTheme(): { theme: Theme; toggle: () => void } {
  const [theme, setTheme] = useState<Theme>(readStored);
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('light', theme === 'light');
    root.classList.toggle('dark', theme === 'dark');
    return () => {
      root.classList.remove('light', 'dark');
    };
  }, [theme]);
  const toggle = useCallback(() => {
    setTheme((current) => {
      const next: Theme = current === 'light' ? 'dark' : 'light';
      try {
        globalThis.localStorage?.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // private mode: the choice lasts until the page closes
      }
      return next;
    });
  }, []);
  return { theme, toggle };
}
