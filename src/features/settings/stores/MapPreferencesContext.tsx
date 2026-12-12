import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
  ReactNode,
} from 'react';
import { getSetting, removeSetting, setSetting } from '@/shared/storage';
import type { MapStyleChoice, SmartFallback, TerrainCamera } from '@/features/maps';
import type { ActivityType, Terrain3DMode } from '@/types';
import { useAuthStore } from '@/shared/app/AuthStore';
import {
  DEFAULT_PREFERENCES,
  parseStoredOverrides,
  parseStoredPreferences,
  type ActivityMapOverride,
  type MapPreferences,
} from '../lib/mapPreferencesStorage';
import {
  forgetHeldOverrides,
  useActivityMapOverrides,
  type ActivityCameraState,
} from '../hooks/useActivityMapOverrides';

export type { ActivityMapOverride, MapPreferences, ActivityCameraState };

const STORAGE_KEY = 'veloq-map-preferences';
const ACTIVITY_OVERRIDES_KEY = 'veloq-map-activity-overrides';

interface MapPreferencesContextValue {
  preferences: MapPreferences;
  isLoaded: boolean;
  setDefaultStyle: (style: MapStyleChoice) => Promise<void>;
  setSmartFallback: (fallback: SmartFallback) => Promise<void>;
  /** The Explore Map's own style, or null to follow the default style again. */
  setGlobalMapStyle: (style: MapStyleChoice | null) => Promise<void>;
  getGlobalMapStyle: () => MapStyleChoice;
  setActivityGroupStyle: (
    activityTypes: ActivityType[],
    style: MapStyleChoice | null
  ) => Promise<void>;
  getStyleForActivity: (activityType: ActivityType, activityId?: string) => MapStyleChoice;
  setTerrain3DMode: (activityType: ActivityType | null, mode: Terrain3DMode) => Promise<void>;
  setTerrain3DModeGroup: (activityTypes: ActivityType[], mode: Terrain3DMode) => Promise<void>;
  getTerrain3DMode: (activityType: ActivityType, activityId?: string) => Terrain3DMode;
  isAnyTerrain3DEnabled: boolean;
  setActivityOverride: (activityId: string, override: ActivityMapOverride) => Promise<void>;
  clearActivityOverride: (activityId: string) => Promise<void>;
  hasActivityOverride: (activityId: string) => boolean;
  getActivityOverride: (activityId: string) => ActivityMapOverride | undefined;
  getActivityCamera: (activityId: string) => TerrainCamera | undefined;
  captureActivityCamera: (activityId: string, camera: TerrainCamera) => void;
  restoreActivityCamera: (activityId: string, previous: ActivityCameraState) => void;
}

type MapPreferenceActions = Pick<
  MapPreferencesContextValue,
  | 'setDefaultStyle'
  | 'setSmartFallback'
  | 'setGlobalMapStyle'
  | 'setActivityGroupStyle'
  | 'setTerrain3DMode'
  | 'setTerrain3DModeGroup'
  | 'setActivityOverride'
  | 'clearActivityOverride'
  | 'captureActivityCamera'
  | 'restoreActivityCamera'
>;

const MapPreferencesContext = createContext<MapPreferencesContextValue | null>(null);
// Setters get their own context so a writer does not render on every value change.
const MapPreferenceActionsContext = createContext<MapPreferenceActions | null>(null);

/**
 * Forget every per-activity override, in each mounted provider and stored.
 * They are keyed by the athlete's activity ids, so the wipe takes them, and a
 * provider still holding them would write them all back with its next change.
 */
export async function forgetActivityMapOverrides(): Promise<void> {
  forgetHeldOverrides();
  await removeSetting(ACTIVITY_OVERRIDES_KEY).catch(() => {});
}

/** Each mounted provider's way to read both stored keys again. */
const preferenceReloaders = new Set<() => Promise<void>>();

/**
 * Read the stored preferences and overrides again into each mounted provider.
 * A restore rewrites both keys, and a provider still holding the old values
 * would write them back over the restored rows with its next change.
 */
export async function reloadMapPreferences(): Promise<void> {
  await Promise.all([...preferenceReloaders].map((reload) => reload()));
}

export function MapPreferencesProvider({ children }: { children: ReactNode }) {
  const [preferences, setPreferences] = useState<MapPreferences>(DEFAULT_PREFERENCES);
  const [activityOverrides, setActivityOverrides] = useState<Record<string, ActivityMapOverride>>(
    {}
  );
  const [isLoaded, setIsLoaded] = useState(false);
  // True once a read of the stored values has succeeded. A write built from the
  // defaults before then would replace every stored value with the few held.
  const readSucceeded = useRef(false);

  // Load on mount and again after a restore, with migration support
  const loadStored = useCallback(async () => {
    try {
      const [saved, savedOverrides] = await Promise.all([
        getSetting(STORAGE_KEY),
        getSetting(ACTIVITY_OVERRIDES_KEY),
      ]);
      let nextPreferences = DEFAULT_PREFERENCES;
      if (saved) {
        try {
          nextPreferences = parseStoredPreferences(JSON.parse(saved)) ?? DEFAULT_PREFERENCES;
        } catch {
          // Invalid JSON
        }
      }
      setPreferences(nextPreferences);
      const valid = savedOverrides ? parseStoredOverrides(savedOverrides) : {};
      setActivityOverrides(valid);
      readSucceeded.current = true;
    } catch {
      // Storage unreadable: keep what is held
    }
    setIsLoaded(true);
  }, []);

  useEffect(() => {
    Promise.resolve().then(loadStored);
    preferenceReloaders.add(loadStored);
    return () => {
      preferenceReloaders.delete(loadStored);
    };
  }, [loadStored]);

  // Save preferences to storage
  const savePreferences = useCallback(
    async (newPrefs: MapPreferences) => {
      if (!readSucceeded.current) {
        await loadStored();
        return;
      }
      await setSetting(STORAGE_KEY, JSON.stringify(newPrefs));
    },
    [loadStored]
  );

  // Set default style - persist inside callback to fix React 18 batching issue
  const setDefaultStyle = useCallback(
    async (style: MapStyleChoice) => {
      setPreferences((prev) => {
        const newPrefs = { ...prev, defaultStyle: style };
        savePreferences(newPrefs).catch((error) => {
          if (__DEV__) {
            console.warn('[MapPreferences] Failed to persist:', error);
          }
        });
        return newPrefs;
      });
    },
    [savePreferences]
  );

  const setSmartFallback = useCallback(
    async (fallback: SmartFallback) => {
      setPreferences((prev) => {
        const newPrefs = { ...prev, smartFallback: fallback };
        savePreferences(newPrefs).catch((error) => {
          if (__DEV__) {
            console.warn('[MapPreferences] Failed to persist:', error);
          }
        });
        return newPrefs;
      });
    },
    [savePreferences]
  );

  const setGlobalMapStyle = useCallback(
    async (style: MapStyleChoice | null) => {
      setPreferences((prev) => {
        const { globalMapStyle: _cleared, ...rest } = prev;
        const newPrefs: MapPreferences = style === null ? rest : { ...rest, globalMapStyle: style };
        savePreferences(newPrefs).catch((error) => {
          if (__DEV__) {
            console.warn('[MapPreferences] Failed to persist:', error);
          }
        });
        return newPrefs;
      });
    },
    [savePreferences]
  );

  const getGlobalMapStyle = useCallback((): MapStyleChoice => {
    return preferences.globalMapStyle ?? preferences.defaultStyle;
  }, [preferences.globalMapStyle, preferences.defaultStyle]);

  // Set style for a group of activity types (batch update) - persist inside callback
  const setActivityGroupStyle = useCallback(
    async (activityTypes: ActivityType[], style: MapStyleChoice | null) => {
      setPreferences((prev) => {
        const newStyles = { ...prev.activityTypeStyles };
        for (const activityType of activityTypes) {
          if (style === null) {
            delete newStyles[activityType];
          } else {
            newStyles[activityType] = style;
          }
        }
        const newPrefs = { ...prev, activityTypeStyles: newStyles };
        savePreferences(newPrefs).catch((error) => {
          if (__DEV__) {
            console.warn('[MapPreferences] Failed to persist:', error);
          }
        });
        return newPrefs;
      });
    },
    [savePreferences]
  );

  // Get style for a specific activity type, with optional per-activity override
  // In demo mode, Swiss activities default to satellite for scenic mountain imagery
  const getStyleForActivity = useCallback(
    (activityType: ActivityType, activityId?: string): MapStyleChoice => {
      if (activityId) {
        const override = activityOverrides[activityId];
        if (override?.style) return override.style;
      }
      if (activityId && useAuthStore.getState().isDemoMode) {
        // Loaded on demand: the demo fixtures are generated when the module first loads.
        const { isSwissDemoActivity } =
          require('@/shared/demo/activity/demoRegion') as typeof import('@/shared/demo/activity/demoRegion');
        if (isSwissDemoActivity(activityId)) return 'satellite';
      }
      return preferences.activityTypeStyles[activityType] ?? preferences.defaultStyle;
    },
    [preferences, activityOverrides]
  );

  // Set 3D terrain mode - null activityType sets the default
  const setTerrain3DMode = useCallback(
    async (activityType: ActivityType | null, mode: Terrain3DMode) => {
      setPreferences((prev) => {
        let newPrefs: MapPreferences;
        if (activityType === null) {
          newPrefs = { ...prev, terrain3DMode: mode };
        } else {
          const newByType = { ...prev.terrain3DModeByType };
          if (mode === prev.terrain3DMode) {
            // Remove override if it matches default
            delete newByType[activityType];
          } else {
            newByType[activityType] = mode;
          }
          newPrefs = { ...prev, terrain3DModeByType: newByType };
        }
        savePreferences(newPrefs).catch((error) => {
          if (__DEV__) {
            console.warn('[MapPreferences] Failed to persist:', error);
          }
        });
        return newPrefs;
      });
    },
    [savePreferences]
  );

  // Set 3D terrain mode for a group of activity types (batch update)
  const setTerrain3DModeGroup = useCallback(
    async (activityTypes: ActivityType[], mode: Terrain3DMode) => {
      setPreferences((prev) => {
        const newByType = { ...prev.terrain3DModeByType };
        for (const activityType of activityTypes) {
          if (mode === prev.terrain3DMode) {
            delete newByType[activityType];
          } else {
            newByType[activityType] = mode;
          }
        }
        const newPrefs: MapPreferences = { ...prev, terrain3DModeByType: newByType };
        savePreferences(newPrefs).catch((error) => {
          if (__DEV__) {
            console.warn('[MapPreferences] Failed to persist:', error);
          }
        });
        return newPrefs;
      });
    },
    [savePreferences]
  );

  // Get 3D terrain mode for a specific activity type, with optional per-activity override
  const getTerrain3DMode = useCallback(
    (activityType: ActivityType, activityId?: string): Terrain3DMode => {
      if (activityId) {
        const override = activityOverrides[activityId];
        if (override?.terrain3D !== undefined) {
          return override.terrain3D ? 'always' : 'off';
        }
      }
      return preferences.terrain3DModeByType[activityType] ?? preferences.terrain3DMode;
    },
    [preferences, activityOverrides]
  );

  const {
    setActivityOverride,
    clearActivityOverride,
    captureActivityCamera,
    restoreActivityCamera,
    getActivityCamera,
    hasActivityOverride,
    getActivityOverride,
  } = useActivityMapOverrides({
    activityOverrides,
    setActivityOverrides,
    readSucceeded,
    loadStored,
  });

  // Check if any activity type has 3D terrain enabled (not 'off')
  const isAnyTerrain3DEnabled = useMemo(() => {
    if (preferences.terrain3DMode !== 'off') return true;
    return Object.values(preferences.terrain3DModeByType).some((v) => v !== 'off');
  }, [preferences.terrain3DMode, preferences.terrain3DModeByType]);

  // Memoize the context value so unrelated parent re-renders (theme, appReady)
  // don't hand every consumer a fresh object and force a full re-render.
  const value = useMemo(
    () => ({
      preferences,
      isLoaded,
      setDefaultStyle,
      setSmartFallback,
      setGlobalMapStyle,
      getGlobalMapStyle,
      setActivityGroupStyle,
      getStyleForActivity,
      setTerrain3DMode,
      setTerrain3DModeGroup,
      getTerrain3DMode,
      isAnyTerrain3DEnabled,
      setActivityOverride,
      clearActivityOverride,
      hasActivityOverride,
      getActivityOverride,
      getActivityCamera,
      captureActivityCamera,
      restoreActivityCamera,
    }),
    [
      preferences,
      isLoaded,
      setDefaultStyle,
      setSmartFallback,
      setGlobalMapStyle,
      getGlobalMapStyle,
      setActivityGroupStyle,
      getStyleForActivity,
      setTerrain3DMode,
      setTerrain3DModeGroup,
      getTerrain3DMode,
      isAnyTerrain3DEnabled,
      setActivityOverride,
      clearActivityOverride,
      hasActivityOverride,
      getActivityOverride,
      getActivityCamera,
      captureActivityCamera,
      restoreActivityCamera,
    ]
  );

  const actions = useMemo<MapPreferenceActions>(
    () => ({
      setDefaultStyle,
      setSmartFallback,
      setGlobalMapStyle,
      setActivityGroupStyle,
      setTerrain3DMode,
      setTerrain3DModeGroup,
      setActivityOverride,
      clearActivityOverride,
      captureActivityCamera,
      restoreActivityCamera,
    }),
    [
      setDefaultStyle,
      setSmartFallback,
      setGlobalMapStyle,
      setActivityGroupStyle,
      setTerrain3DMode,
      setTerrain3DModeGroup,
      setActivityOverride,
      clearActivityOverride,
      captureActivityCamera,
      restoreActivityCamera,
    ]
  );

  return (
    <MapPreferenceActionsContext.Provider value={actions}>
      <MapPreferencesContext.Provider value={value}>{children}</MapPreferencesContext.Provider>
    </MapPreferenceActionsContext.Provider>
  );
}

export function useMapPreferences(): MapPreferencesContextValue {
  const context = useContext(MapPreferencesContext);
  if (!context) {
    throw new Error('useMapPreferences must be used within a MapPreferencesProvider');
  }
  return context;
}

export function useMapPreferenceActions(): MapPreferenceActions {
  const context = useContext(MapPreferenceActionsContext);
  if (!context) {
    throw new Error('useMapPreferenceActions must be used within a MapPreferencesProvider');
  }
  return context;
}
