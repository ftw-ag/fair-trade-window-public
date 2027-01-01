import { useEffect, useState } from 'react';

export type Theme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'ftw-ag:theme';
export const SLEEPY_STORAGE_KEY = 'ftw-ag:sleepy';
const THEME_EVENT = 'ftw-ag:theme-change';
const SLEEPY_EVENT = 'ftw-ag:sleepy-change';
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

/** Sleepy layers a warmer, softer palette over light or dark. It is off by default. */
export function readSleepyPreference(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(SLEEPY_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function syncThemeColor() {
  if (typeof document === 'undefined') return;
  const theme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  const sleepy = document.documentElement.dataset.sleepy === 'true';
  const meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) return;
  meta.setAttribute('content', theme === 'dark'
    ? (sleepy ? '#0d0a07' : '#101214')
    : (sleepy ? '#f2eadc' : '#ffffff'));
}

export function applyThemePreference(theme: Theme) {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = theme;
    syncThemeColor();
  }
}

export function applySleepyPreference(enabled: boolean) {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.sleepy = enabled ? 'true' : 'false';
    syncThemeColor();
  }
}

export function setThemePreference(theme: Theme) {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {}
  applyThemePreference(theme);
  window.dispatchEvent(new Event(THEME_EVENT));
}

export function setSleepyPreference(enabled: boolean) {
  try {
    window.localStorage.setItem(SLEEPY_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {}
  applySleepyPreference(enabled);
  window.dispatchEvent(new Event(SLEEPY_EVENT));
}

/** Apply the saved (or first-visit) appearance before React paints and sync other tabs. */
export function initTheme() {
  applyThemePreference(readThemePreference());
  applySleepyPreference(readSleepyPreference());
  const onStorage = (event: StorageEvent) => {
    if (event.key === THEME_STORAGE_KEY) applyThemePreference(readThemePreference());
    if (event.key === SLEEPY_STORAGE_KEY) applySleepyPreference(readSleepyPreference());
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

export function useSleepyPreference() {
  const [sleepy, setSleepyState] = useState<boolean>(readSleepyPreference);

  useEffect(() => {
    const sync = () => setSleepyState(readSleepyPreference());
    window.addEventListener(SLEEPY_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(SLEEPY_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  function setSleepy(next: boolean) {
    setSleepyState(next);
    setSleepyPreference(next);
  }

  return { sleepy, setSleepy };
}
