import { create } from 'zustand';
import { getSetting, setSetting } from '@/shared/storage';
import { EXPERIMENTAL_FEATURES, type ExperimentalFeatureKey } from '../lib/experimentalFeatures';
import { SECTION_ROW_STYLES, type SectionRowStyle } from '../lib/sectionRowStyles';
import { setUsbWatchEnabled } from '@/shared/native/usbWatch';
import { safeJsonParse } from '@/shared/validation/validation';

const SECTION_ROW_STYLE_KEY = 'veloq-section-row-style';
const DEBUG_MODE_KEY = 'veloq-debug-mode';
/** The row holding the athlete's experimental choices. The engine reads it as `EXPERIMENTAL`. */
export const EXPERIMENTAL_KEY = 'veloq-experimental';

type ExperimentalChoices = Partial<Record<ExperimentalFeatureKey, boolean>>;

interface DebugState {
  /** Whether the debug toggle has been revealed via 5-tap gesture */
  unlocked: boolean;
  /** Whether debug overlays are currently shown */
  enabled: boolean;
  isLoaded: boolean;

  /** Per-feature choices. A feature never switched is off. */
  experimentalFeatures: ExperimentalChoices;

  /** Developer-only row style of an unnamed section in the Sections list. */
  sectionRowStyle: SectionRowStyle;
  setSectionRowStyle: (style: SectionRowStyle) => Promise<void>;
  loadSectionRowStyle: () => Promise<void>;

  initialise: () => Promise<void>;
  unlock: () => Promise<void>;
  setEnabled: (enabled: boolean) => Promise<void>;
  setExperimentalFeature: (key: ExperimentalFeatureKey, on: boolean) => Promise<void>;
}

async function persistExperimental(features: ExperimentalChoices) {
  return setSetting(EXPERIMENTAL_KEY, JSON.stringify({ features }));
}

/**
 * The choices a stored row holds, and whether the row must be rewritten. A row written while a
 * master switch existed holds `enabled` beside the choices. A choice made under a master that was
 * off never showed anything, so it folds to off and the row is rewritten without the flag. A
 * choice for a feature that has since left the experimental page is dropped the same way. A row
 * that does not parse to an object reads as no choices and is rewritten clean.
 */
export function experimentalFromStored(stored: string | null): {
  features: ExperimentalChoices;
  rewrite: boolean;
} {
  if (!stored) return { features: {}, rewrite: false };
  const parsed = safeJsonParse<{ enabled?: unknown; features?: Record<string, unknown> } | null>(
    stored,
    null
  );
  if (parsed === null || typeof parsed !== 'object') return { features: {}, rewrite: true };
  const retiredMaster = 'enabled' in parsed ? parsed.enabled === true : null;
  const features: ExperimentalChoices = {};
  const known = new Set<string>(EXPERIMENTAL_FEATURES.map((feature) => feature.key));
  let retiredChoice = false;
  for (const [key, value] of Object.entries((parsed.features ?? {}) as Record<string, unknown>)) {
    if (typeof value !== 'boolean') continue;
    if (!known.has(key)) {
      retiredChoice = true;
      continue;
    }
    features[key as ExperimentalFeatureKey] = retiredMaster === false ? false : value;
  }
  return { features, rewrite: retiredMaster !== null || retiredChoice };
}

async function readExperimental(): Promise<ExperimentalChoices> {
  try {
    const { features, rewrite } = experimentalFromStored(await getSetting(EXPERIMENTAL_KEY));
    if (rewrite) await persistExperimental(features);
    return features;
  } catch {
    return {};
  }
}

export const useDebugStore = create<DebugState>((set, get) => ({
  unlocked: false,
  enabled: false,
  isLoaded: false,
  experimentalFeatures: {},
  sectionRowStyle: 'today',

  setSectionRowStyle: async (style) => {
    if ((await setSetting(SECTION_ROW_STYLE_KEY, style)) === false) return;
    set({ sectionRowStyle: style });
  },

  loadSectionRowStyle: async () => {
    const stored = await getSetting(SECTION_ROW_STYLE_KEY);
    if (stored && (SECTION_ROW_STYLES as readonly string[]).includes(stored)) {
      set({ sectionRowStyle: stored as SectionRowStyle });
    }
  },

  initialise: async () => {
    try {
      const stored = await getSetting(DEBUG_MODE_KEY);
      const experimentalFeatures = await readExperimental();
      set({ experimentalFeatures });
      setUsbWatchEnabled(experimentalFeatures.usbWatch === true);
      if (stored) {
        const parsed = safeJsonParse<{ enabled?: unknown; features?: Record<string, unknown> }>(
          stored,
          {}
        );
        const enabled = parsed.enabled === true;
        set({
          unlocked: enabled,
          enabled,
          isLoaded: true,
        });
      } else {
        set({ isLoaded: true });
      }
    } catch {
      set({ isLoaded: true });
    }
  },

  unlock: async () => {
    set({ unlocked: true });
  },

  setEnabled: async (enabled: boolean) => {
    if ((await setSetting(DEBUG_MODE_KEY, JSON.stringify({ enabled }))) === false) return;
    set({ enabled, unlocked: enabled });
  },

  setExperimentalFeature: async (key, on) => {
    const features = { ...get().experimentalFeatures, [key]: on };
    if ((await persistExperimental(features)) === false) return;
    set({ experimentalFeatures: features });
    if (key === 'usbWatch') setUsbWatchEnabled(on);
  },
}));

/** Initialise debug store and wire up FFI metric recording */
export async function initialiseDebugStore(): Promise<void> {
  await useDebugStore.getState().initialise();
  syncDebugToFFI();
}

let unsubscribeFromStore: (() => void) | null = null;

/** Sync debug enabled state to EngineClient for FFI metric recording */
function syncDebugToFFI(): void {
  const { setAppMetricsEnabled, recordFFIMetric } = require('@/shared/debug/renderTimer');
  setAppMetricsEnabled(useDebugStore.getState().enabled);
  // Initialisation runs at launch and after every restore; hold one listener.
  unsubscribeFromStore?.();
  unsubscribeFromStore = null;
  let engine: { setMetricRecorder: (r: unknown) => void; setDebugEnabled: (e: boolean) => void };
  try {
    engine = require('veloqrs').EngineClient;
    engine.setMetricRecorder(recordFFIMetric);
    engine.setDebugEnabled(useDebugStore.getState().enabled);
  } catch {
    // Native module not available (web/Expo Go)
    engine = { setMetricRecorder: () => {}, setDebugEnabled: () => {} };
  }
  unsubscribeFromStore = useDebugStore.subscribe((state) => {
    setAppMetricsEnabled(state.enabled);
    engine.setDebugEnabled(state.enabled);
  });
}
