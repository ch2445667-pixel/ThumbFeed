'use client';

import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  AppearanceSettings,
  DEFAULT_APPEARANCE,
  GlassStyleId,
  IDB_BG_SENTINEL,
  computeGlassCssVariables,
  getGlassStylePresetById,
  loadAppearanceSettings,
  sanitizeAppearanceSettings,
  saveAppearanceSettings,
} from './appearance';
import {
  loadCustomBackgroundBlob,
  saveCustomBackgroundBlob,
  deleteCustomBackgroundBlob,
  dataUrlToBlob,
} from './bgStorage';

interface AppearanceContextValue {
  settings: AppearanceSettings;
  resolvedBgUrl: string;
  hydrated: boolean;
  updateSettings: (partial: Partial<AppearanceSettings>) => void;
  setCustomBackgroundBlob: (blob: Blob) => Promise<void>;
  clearCustomBackground: () => void;
  selectGlassStyle: (style: GlassStyleId) => void;
  resetAppearance: () => void;
  isAppearanceOpen: boolean;
  setIsAppearanceOpen: (open: boolean) => void;
  storageWarning: string | null;
  clearStorageWarning: () => void;
}

interface AppearanceBackdropValue {
  settings: AppearanceSettings;
  resolvedBgUrl: string;
}

const AppearanceContext = createContext<AppearanceContextValue | null>(null);
const AppearanceBackdropContext = createContext<AppearanceBackdropValue | null>(null);

function applyCssVariablesToRoot(settings: AppearanceSettings) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const vars = computeGlassCssVariables(settings);
  for (const [key, value] of Object.entries(vars)) {
    root.style.setProperty(key, value);
  }
  root.setAttribute('data-glass-style', settings.style);
  root.setAttribute('data-performance-mode', settings.performanceMode ? 'true' : 'false');
}

export function AppearanceProvider({ children }: { children: React.ReactNode }) {
  const [settings, setSettings] = useState<AppearanceSettings>(DEFAULT_APPEARANCE);
  const [resolvedBgUrl, setResolvedBgUrl] = useState<string>('');
  const [hydrated, setHydrated] = useState(false);
  const [isAppearanceOpen, setIsAppearanceOpen] = useState(false);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);

  const objectUrlRef = useRef<string | null>(null);
  const persistTimerRef = useRef<number | null>(null);
  const pendingPersistRef = useRef<AppearanceSettings | null>(null);
  const rafRef = useRef<number | null>(null);

  const revokeObjectUrl = useCallback(() => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
  }, []);

  const schedulePersist = useCallback((next: AppearanceSettings) => {
    pendingPersistRef.current = next;
    if (typeof window === 'undefined') return;
    if (persistTimerRef.current !== null) {
      window.clearTimeout(persistTimerRef.current);
    }
    persistTimerRef.current = window.setTimeout(() => {
      persistTimerRef.current = null;
      const toSave = pendingPersistRef.current;
      pendingPersistRef.current = null;
      if (!toSave) return;
      const res = saveAppearanceSettings(toSave);
      if (!res.ok && res.error) {
        setStorageWarning(res.error);
      } else {
        setStorageWarning(null);
      }
    }, 180);
  }, []);

  const commitImmediate = useCallback(
    (next: AppearanceSettings) => {
      const clean = sanitizeAppearanceSettings(next);
      setSettings(clean);
      if (persistTimerRef.current !== null) {
        window.clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
      pendingPersistRef.current = null;
      const res = saveAppearanceSettings(clean);
      if (!res.ok && res.error) {
        setStorageWarning(res.error);
      } else {
        setStorageWarning(null);
      }
    },
    []
  );

  // Hydrate saved appearance + migrate legacy base64 data URLs to IndexedDB on mount
  useEffect(() => {
    let cancelled = false;
    const loaded = loadAppearanceSettings();
    setSettings(loaded);
    applyCssVariablesToRoot(loaded);
    setHydrated(true);

    (async () => {
      if (loaded.customBgImage === IDB_BG_SENTINEL) {
        const blob = await loadCustomBackgroundBlob();
        if (cancelled) return;
        if (blob) {
          revokeObjectUrl();
          const url = URL.createObjectURL(blob);
          objectUrlRef.current = url;
          setResolvedBgUrl(url);
        } else {
          setResolvedBgUrl('');
        }
      } else if (loaded.customBgImage.startsWith('data:image/')) {
        // Automatic one-time migration out of localStorage into IndexedDB
        const blob = await dataUrlToBlob(loaded.customBgImage);
        if (cancelled) return;
        if (blob && (await saveCustomBackgroundBlob(blob))) {
          if (cancelled) return;
          revokeObjectUrl();
          const url = URL.createObjectURL(blob);
          objectUrlRef.current = url;
          setResolvedBgUrl(url);
          const migrated: AppearanceSettings = { ...loaded, customBgImage: IDB_BG_SENTINEL };
          setSettings(migrated);
          saveAppearanceSettings(migrated);
        } else {
          setResolvedBgUrl(loaded.customBgImage);
        }
      } else {
        setResolvedBgUrl(loaded.customBgImage);
      }
    })();

    const flushPending = () => {
      if (pendingPersistRef.current) {
        saveAppearanceSettings(pendingPersistRef.current);
        pendingPersistRef.current = null;
      }
    };
    window.addEventListener('pagehide', flushPending);

    return () => {
      cancelled = true;
      window.removeEventListener('pagehide', flushPending);
      flushPending();
      if (persistTimerRef.current !== null) {
        window.clearTimeout(persistTimerRef.current);
      }
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
      revokeObjectUrl();
    };
  }, [revokeObjectUrl]);

  // Apply CSS custom properties batched on animation frame
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
    }
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      applyCssVariablesToRoot(settings);
    });
  }, [settings]);

  const updateSettings = useCallback(
    (partial: Partial<AppearanceSettings>) => {
      setSettings((prev) => {
        const clean = sanitizeAppearanceSettings({ ...prev, ...partial });
        if (partial.customBgImage !== undefined && partial.customBgImage !== IDB_BG_SENTINEL) {
          revokeObjectUrl();
          setResolvedBgUrl(clean.customBgImage);
          if (!clean.customBgImage) {
            deleteCustomBackgroundBlob().catch(() => {});
          }
        }
        schedulePersist(clean);
        return clean;
      });
    },
    [revokeObjectUrl, schedulePersist]
  );

  const setCustomBackgroundBlob = useCallback(
    async (blob: Blob) => {
      const saved = await saveCustomBackgroundBlob(blob);
      if (!saved) {
        setStorageWarning('Could not save custom background image in browser storage.');
        return;
      }
      revokeObjectUrl();
      const nextUrl = URL.createObjectURL(blob);
      objectUrlRef.current = nextUrl;
      setResolvedBgUrl(nextUrl);
      setStorageWarning(null);
      setSettings((prev) => {
        const clean = sanitizeAppearanceSettings({ ...prev, customBgImage: IDB_BG_SENTINEL });
        commitImmediate(clean);
        return clean;
      });
    },
    [commitImmediate, revokeObjectUrl]
  );

  const clearCustomBackground = useCallback(() => {
    revokeObjectUrl();
    setResolvedBgUrl('');
    deleteCustomBackgroundBlob().catch(() => {});
    setSettings((prev) => {
      const clean = sanitizeAppearanceSettings({ ...prev, customBgImage: '' });
      commitImmediate(clean);
      return clean;
    });
  }, [commitImmediate, revokeObjectUrl]);

  const selectGlassStyle = useCallback(
    (style: GlassStyleId) => {
      const preset = getGlassStylePresetById(style);
      setSettings((prev) => {
        const clean = sanitizeAppearanceSettings({
          ...prev,
          style,
          glassBlur: preset.defaultBlur,
          glassOpacity: preset.defaultOpacity,
          bgDim: preset.defaultDim,
        });
        schedulePersist(clean);
        return clean;
      });
    },
    [schedulePersist]
  );

  const resetAppearance = useCallback(() => {
    revokeObjectUrl();
    setResolvedBgUrl('');
    deleteCustomBackgroundBlob().catch(() => {});
    commitImmediate({ ...DEFAULT_APPEARANCE });
  }, [commitImmediate, revokeObjectUrl]);

  const clearStorageWarning = useCallback(() => setStorageWarning(null), []);

  const backdropValue = useMemo<AppearanceBackdropValue>(
    () => ({ settings, resolvedBgUrl }),
    [settings, resolvedBgUrl]
  );

  const value = useMemo<AppearanceContextValue>(
    () => ({
      settings,
      resolvedBgUrl,
      hydrated,
      updateSettings,
      setCustomBackgroundBlob,
      clearCustomBackground,
      selectGlassStyle,
      resetAppearance,
      isAppearanceOpen,
      setIsAppearanceOpen,
      storageWarning,
      clearStorageWarning,
    }),
    [
      settings,
      resolvedBgUrl,
      hydrated,
      updateSettings,
      setCustomBackgroundBlob,
      clearCustomBackground,
      selectGlassStyle,
      resetAppearance,
      isAppearanceOpen,
      storageWarning,
      clearStorageWarning,
    ]
  );

  return (
    <AppearanceBackdropContext.Provider value={backdropValue}>
      <AppearanceContext.Provider value={value}>
        {children}
      </AppearanceContext.Provider>
    </AppearanceBackdropContext.Provider>
  );
}

export function useAppearance(): AppearanceContextValue {
  const ctx = useContext(AppearanceContext);
  if (!ctx) {
    throw new Error('useAppearance must be used inside AppearanceProvider');
  }
  return ctx;
}

export function useAppearanceBackdrop(): AppearanceBackdropValue {
  const ctx = useContext(AppearanceBackdropContext);
  if (!ctx) {
    throw new Error('useAppearanceBackdrop must be used inside AppearanceProvider');
  }
  return ctx;
}
