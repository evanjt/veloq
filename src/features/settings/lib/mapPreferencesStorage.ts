import type { MapStyleChoice, SmartFallback } from '@/features/maps';
import type { ActivityType, Terrain3DMode } from '@/types';
import { isActivityType } from '@/types';

const VALID_TERRAIN_MODES = new Set<Terrain3DMode>(['off', 'smart', 'always']);

export interface ActivityMapOverride {
  style?: MapStyleChoice;
  terrain3D?: boolean;
}

export interface MapPreferences {
  defaultStyle: MapStyleChoice;
  /** The basemap smart draws where imagery is not sharp. */
  smartFallback: SmartFallback;
  globalMapStyle?: MapStyleChoice;
  activityTypeStyles: Partial<Record<ActivityType, MapStyleChoice>>;
  terrain3DMode: Terrain3DMode;
  terrain3DModeByType: Partial<Record<ActivityType, Terrain3DMode>>;
}

export const DEFAULT_PREFERENCES: MapPreferences = {
  defaultStyle: 'light',
  smartFallback: 'theme',
  activityTypeStyles: {},
  terrain3DMode: 'smart',
  terrain3DModeByType: {},
};

/** Valid map style values */
const VALID_MAP_STYLES = new Set<MapStyleChoice>(['light', 'dark', 'satellite', 'smart']);

const VALID_SMART_FALLBACKS = new Set<SmartFallback>(['theme', 'light', 'dark']);

/** Migrate legacy boolean terrain preferences to Terrain3DMode */
export function migrateBooleanTerrain(obj: Record<string, unknown>): {
  terrain3DMode: Terrain3DMode;
  terrain3DModeByType: Partial<Record<ActivityType, Terrain3DMode>>;
} {
  // Migrate terrain3DDefault: true → 'always', false → 'off'
  let terrain3DMode: Terrain3DMode = DEFAULT_PREFERENCES.terrain3DMode;
  if (typeof obj.terrain3DDefault === 'boolean') {
    terrain3DMode = obj.terrain3DDefault ? 'always' : 'off';
  } else if (
    typeof obj.terrain3DMode === 'string' &&
    VALID_TERRAIN_MODES.has(obj.terrain3DMode as Terrain3DMode)
  ) {
    terrain3DMode = obj.terrain3DMode as Terrain3DMode;
  }

  // Migrate terrain3DByType: boolean → Terrain3DMode
  const terrain3DModeByType: Partial<Record<ActivityType, Terrain3DMode>> = {};
  if (typeof obj.terrain3DByType === 'object' && obj.terrain3DByType !== null) {
    for (const [key, val] of Object.entries(obj.terrain3DByType as Record<string, unknown>)) {
      if (!isActivityType(key)) continue;
      if (typeof val === 'boolean') {
        terrain3DModeByType[key] = val ? 'always' : 'off';
      }
    }
  } else if (typeof obj.terrain3DModeByType === 'object' && obj.terrain3DModeByType !== null) {
    for (const [key, val] of Object.entries(obj.terrain3DModeByType as Record<string, unknown>)) {
      if (!isActivityType(key) || !VALID_TERRAIN_MODES.has(val as Terrain3DMode)) continue;
      terrain3DModeByType[key] = val as Terrain3DMode;
    }
  }

  return { terrain3DMode, terrain3DModeByType };
}

/**
 * Validate and normalise stored preferences, handling migration from legacy booleans.
 */
export function parseStoredPreferences(value: unknown): MapPreferences | null {
  if (typeof value !== 'object' || value === null) return null;
  const obj = value as Record<string, unknown>;

  // Validate defaultStyle
  if (
    typeof obj.defaultStyle !== 'string' ||
    !VALID_MAP_STYLES.has(obj.defaultStyle as MapStyleChoice)
  ) {
    return null;
  }

  // Validate activityTypeStyles if present
  const activityTypeStyles: Partial<Record<ActivityType, MapStyleChoice>> = {};
  if (typeof obj.activityTypeStyles === 'object' && obj.activityTypeStyles !== null) {
    for (const [key, val] of Object.entries(obj.activityTypeStyles as Record<string, unknown>)) {
      if (!isActivityType(key) || !VALID_MAP_STYLES.has(val as MapStyleChoice)) continue;
      activityTypeStyles[key] = val as MapStyleChoice;
    }
  }

  // Parse optional globalMapStyle
  const globalMapStyle =
    typeof obj.globalMapStyle === 'string' &&
    VALID_MAP_STYLES.has(obj.globalMapStyle as MapStyleChoice)
      ? (obj.globalMapStyle as MapStyleChoice)
      : undefined;

  const smartFallback = VALID_SMART_FALLBACKS.has(obj.smartFallback as SmartFallback)
    ? (obj.smartFallback as SmartFallback)
    : DEFAULT_PREFERENCES.smartFallback;

  // Migrate or parse terrain3D settings
  const { terrain3DMode, terrain3DModeByType } = migrateBooleanTerrain(obj);

  return {
    defaultStyle: obj.defaultStyle as MapStyleChoice,
    smartFallback,
    ...(globalMapStyle && { globalMapStyle }),
    activityTypeStyles,
    terrain3DMode,
    terrain3DModeByType,
  };
}

/** Parse the stored per-activity overrides, dropping entries that carry no valid field. */
export function parseStoredOverrides(raw: string): Record<string, ActivityMapOverride> {
  const valid: Record<string, ActivityMapOverride> = {};
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return valid;
    for (const [key, val] of Object.entries(parsed)) {
      if (typeof val !== 'object' || val === null) continue;
      const entry = val as Record<string, unknown>;
      const override: ActivityMapOverride = {};
      if (typeof entry.style === 'string' && VALID_MAP_STYLES.has(entry.style as MapStyleChoice)) {
        override.style = entry.style as MapStyleChoice;
      }
      if (typeof entry.terrain3D === 'boolean') {
        override.terrain3D = entry.terrain3D;
      }
      if (override.style !== undefined || override.terrain3D !== undefined) {
        valid[key] = override;
      }
    }
  } catch {
    // Invalid JSON
  }
  return valid;
}
