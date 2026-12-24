import { useEffect, useState } from 'react';

export type Theme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'ftw-ag:theme';
const THEME_EVENT = 'ftw-ag:theme-change';
const DARK_QUERY = '(prefers-color-scheme: dark)';

/** Use an explicit saved choice; otherwise start from the device appearance. */
export function readThemePreference(): Theme {
  if (typeof window === 'undefined') return 'light';
  try {
    const value = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (value === 'light' || value === 'dark') return value;
  } catch {}
  if (typeof window.matchMedia === 'function' && window.matchMedia(DARK_QUERY).matches) return 'dark';
  return 'light';
}

export function applyThemePreference(theme: Theme) {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#101214' : '#ffffff');
  }
}

export function setThemePreference(theme: Theme) {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {}
  applyThemePreference(theme);
  window.dispatchEvent(new Event(THEME_EVENT));
}

/** Apply the saved (or first-visit) theme before React paints and sync other tabs. */
export function initTheme() {
  applyThemePreference(readThemePreference());
  const onStorage = (event: StorageEvent) => {
    if (event.key === THEME_STORAGE_KEY) applyThemePreference(readThemePreference());
  };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}

export function useThemePreference() {
  const [theme, setThemeState] = useState<Theme>(readThemePreference);

  useEffect(() => {
    const sync = () => setThemeState(readThemePreference());
    window.addEventListener(THEME_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(THEME_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  function setTheme(next: Theme) {
    setThemeState(next);
    setThemePreference(next);
  }

  return { theme, setTheme };
}
