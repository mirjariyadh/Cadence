import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  applyDeviceVisualPrefsToDom,
  getStoredDraftingGridIntensity,
  getStoredUiDensity,
} from '../lib/devicePrefsService';
import { markAppPreferencesUpdated, notifyAiMemoryUpdated } from '../lib/geminiEmailService';

export type ThemePreference = 'light' | 'dark' | 'system';

interface ThemeContextValue {
  theme: ThemePreference;
  resolvedTheme: 'light' | 'dark';
  isDark: boolean;
  setTheme: (next: ThemePreference) => void;
  previewTheme: (next: ThemePreference | null) => void;
  toggleTheme: () => void;
}

export const THEME_STORAGE_KEY = 'cadence_theme';
export const THEME_V2_MIGRATION_KEY = 'cadence_theme_v2_warm_light';
export const THEME_UPDATED_EVENT = 'cadence:theme-updated';

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function getStoredThemePreference(): ThemePreference {
  try {
    if (!window.localStorage.getItem(THEME_V2_MIGRATION_KEY)) {
      window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
      window.localStorage.setItem(THEME_V2_MIGRATION_KEY, '1');
      return 'light';
    }
    const val = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (val === 'light' || val === 'dark' || val === 'system') {
      return val;
    }
  } catch {
    // Ignore storage read errors in restricted contexts
  }
  return 'light';
}

export function saveStoredThemePreference(
  next: ThemePreference,
  options?: { silent?: boolean }
): void {
  try {
    const prev = getStoredThemePreference();
    window.localStorage.setItem(THEME_STORAGE_KEY, next);
    window.dispatchEvent(new Event(THEME_UPDATED_EVENT));
    if (!options?.silent && next !== prev) {
      markAppPreferencesUpdated();
      notifyAiMemoryUpdated();
    }
  } catch {
    // Ignore storage write errors
  }
}

function getSystemDark(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<ThemePreference>(() => getStoredThemePreference());
  const [previewOverride, setPreviewOverride] = useState<ThemePreference | null>(null);
  const [systemDark, setSystemDark] = useState<boolean>(() => getSystemDark());

  const effectiveTheme = previewOverride ?? theme;
  const resolvedTheme: 'light' | 'dark' =
    effectiveTheme === 'system' ? (systemDark ? 'dark' : 'light') : effectiveTheme;
  const isDark = resolvedTheme === 'dark';

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', isDark);
  }, [isDark]);

  // Apply machine-local visual preferences (density + drafting grid opacity) on startup
  useEffect(() => {
    applyDeviceVisualPrefsToDom(getStoredUiDensity(), getStoredDraftingGridIntensity());
  }, []);

  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', handleChange);
    return () => mq.removeEventListener('change', handleChange);
  }, []);

  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key === THEME_STORAGE_KEY) {
        setThemeState(getStoredThemePreference());
      }
    };
    const handleThemeSync = () => {
      setThemeState(getStoredThemePreference());
    };
    window.addEventListener('storage', handleStorage);
    window.addEventListener(THEME_UPDATED_EVENT, handleThemeSync);
    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener(THEME_UPDATED_EVENT, handleThemeSync);
    };
  }, []);

  const setTheme = useCallback((next: ThemePreference) => {
    setPreviewOverride(null);
    setThemeState(next);
    saveStoredThemePreference(next);
  }, []);

  const previewTheme = useCallback((next: ThemePreference | null) => {
    setPreviewOverride(next);
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(isDark ? 'light' : 'dark');
  }, [isDark, setTheme]);

  return (
    <ThemeContext.Provider
      value={{
        theme,
        resolvedTheme,
        isDark,
        setTheme,
        previewTheme,
        toggleTheme,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used within ThemeProvider');
  }
  return ctx;
}
