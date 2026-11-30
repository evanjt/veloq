/**
 * Route matching settings store.
 * Controls whether route matching is enabled and other route-related preferences.
 */

import { settings } from 'veloqrs';
import { create } from 'zustand';
import { getSetting, setSetting } from '@/shared/storage';
import { debug } from '@/shared/debug/debug';
import { safeJsonParseWithSchema } from '@/shared/validation/validation';

const log = debug.create('RouteSettings');

const ROUTE_SETTINGS_KEY = 'veloq-route-settings';

/**
 * The engine's own copy of the switch. Rust owns what the engine does, so the
 * refusal lives there and this store writes through to it; the key is Rust's
 * (`settings_keys::DETECTION_ENABLED`) and absent means on.
 */
const DETECTION_ENABLED_KEY = '__detection_enabled';

interface RouteSettings {
  /** Whether route matching feature is enabled */
  enabled: boolean;
}

const DEFAULT_SETTINGS: RouteSettings = {
  enabled: true, // Enabled by default - efficient Rust implementation
};

/**
 * Type guard for RouteSettings
 */
function isRouteSettings(value: unknown): value is RouteSettings {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  // enabled is optional in partial, so just check it's boolean if present
  if ('enabled' in obj && typeof obj.enabled !== 'boolean') return false;
  return true;
}

// A retired field left behind in storage must not ride back into state, or
// every later write persists it again.
function pickSettings(parsed: Partial<RouteSettings>): RouteSettings {
  return {
    enabled: parsed.enabled ?? DEFAULT_SETTINGS.enabled,
  };
}

/** The engine's held value for the switch, or undefined when it holds none. */
function engineSwitch(): boolean | undefined {
  const held = settings.getSetting(DETECTION_ENABLED_KEY);
  return held === '0' || held === '1' ? held === '1' : undefined;
}

/** The one writer of the stored copy, so every path leaves it as the engine has it. */
function persistStored(routeSettings: RouteSettings): void {
  setSetting(ROUTE_SETTINGS_KEY, JSON.stringify(routeSettings)).catch((error) => {
    log.error('Failed to save settings:', error);
  });
}

/**
 * Hand the stored copy of the switch to the engine, which owns it. A restore
 * from a backup that carries only the stored copy would otherwise lose to the
 * value the engine held before the restore.
 */
export async function adoptStoredDetectionSwitch(): Promise<void> {
  const stored = await getSetting(ROUTE_SETTINGS_KEY);
  if (!stored) return;
  const parsed = pickSettings(safeJsonParseWithSchema(stored, isRouteSettings, DEFAULT_SETTINGS));
  settings.setSetting(DETECTION_ENABLED_KEY, parsed.enabled ? '1' : '0');
}

interface RouteSettingsState {
  settings: RouteSettings;
  isLoaded: boolean;

  // Actions
  initialise: () => Promise<void>;
  /** Read the stored settings again, after something else wrote them. */
  reload: () => Promise<void>;
  setEnabled: (enabled: boolean) => Promise<void>;
}

export const useRouteSettings = create<RouteSettingsState>((set, get) => ({
  settings: DEFAULT_SETTINGS,
  isLoaded: false,

  initialise: async () => {
    try {
      const stored = await getSetting(ROUTE_SETTINGS_KEY);
      if (stored) {
        const parsed = safeJsonParseWithSchema(stored, isRouteSettings, DEFAULT_SETTINGS);
        set({
          settings: pickSettings(parsed),
          isLoaded: true,
        });
      } else {
        set({ isLoaded: true });
      }
      const { getEngine } = require('@/shared/native/engine');
      const engine = getEngine();
      if (engine) {
        // The engine owns the switch: a linked browser writes it there alone,
        // so a held value wins and the stored copy follows it. Only an engine
        // holding nothing is seeded from the stored copy.
        const held = engineSwitch();
        if (held === undefined) {
          // The delegate holds this write until the engine opens on a cold start.
          settings.setSetting(DETECTION_ENABLED_KEY, get().settings.enabled ? '1' : '0');
        } else if (held !== get().settings.enabled) {
          const adopted = { ...get().settings, enabled: held };
          set({ settings: adopted });
          persistStored(adopted);
        }
      }
    } catch {
      set({ isLoaded: true });
    }
  },

  reload: async () => {
    try {
      const stored = await getSetting(ROUTE_SETTINGS_KEY);
      const parsed = stored
        ? safeJsonParseWithSchema(stored, isRouteSettings, DEFAULT_SETTINGS)
        : DEFAULT_SETTINGS;
      const routeSettings = pickSettings(parsed);
      // The engine owns the switch, and a linked browser writes it there
      // alone, so the engine's value wins over the stored copy.
      const { getEngine } = require('@/shared/native/engine');
      const engine = getEngine();
      const held = engineSwitch();
      if (held !== undefined && held !== routeSettings.enabled) {
        routeSettings.enabled = held;
        persistStored(routeSettings);
      }
      const changed = routeSettings.enabled !== get().settings.enabled;
      set({ settings: routeSettings, isLoaded: true });
      // Section counts and highlights read on these channels, and a settings
      // announcement alone does not reach them.
      if (changed) {
        engine?.triggerRefresh?.('sections');
        engine?.triggerRefresh?.('groups');
      }
    } catch (error) {
      log.error('Failed to reload settings:', error);
    }
  },

  setEnabled: async (enabled: boolean) => {
    set((state) => {
      const newSettings = { ...state.settings, enabled };
      persistStored(newSettings);
      return { settings: newSettings };
    });

    try {
      const { getEngine } = require('@/shared/native/engine');
      const engine = getEngine();
      if (engine) {
        // The engine starts a conditioning detect at the end of every stored
        // batch and used to know nothing about this switch, so with it off it
        // kept cutting the catalogue while the screens looked away.
        // Written before the refresh below, so nothing can start a detect in
        // the window between the two.
        settings.setSetting(DETECTION_ENABLED_KEY, enabled ? '1' : '0');
        // Notify UI to update sections/routes visibility
        engine.triggerRefresh('sections');
        engine.triggerRefresh('groups');
        if (enabled) {
          // Trigger activity refresh so sync picks up and runs detection
          engine.triggerRefresh('activities');
        }
      }
    } catch {
      // Engine might not be available yet
    }
  },
}));

// Helper for synchronous access
export function isRouteMatchingEnabled(): boolean {
  return useRouteSettings.getState().settings.enabled;
}

// Initialise route settings (call during app startup)
export async function initialiseRouteSettings(): Promise<void> {
  await useRouteSettings.getState().initialise();
}
