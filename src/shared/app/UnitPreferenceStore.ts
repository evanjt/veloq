import { create } from 'zustand';
import { settings } from 'veloqrs';
import { getSetting, setSetting } from '@/shared/storage';
import { getLocales } from 'expo-localization';

const UNIT_PREFERENCE_KEY = 'veloq-unit-preference';
const DEVICE_UNIT_SYSTEM_KEY = 'veloq-device-unit-system';

export type UnitPreference = 'auto' | 'metric' | 'imperial';

/** What decided the engine's unit system. */
export type UnitSystemSource = 'athlete' | 'intervals.icu' | 'device';

/** The unit system the engine resolved for the athlete, and what decided it. */
export interface ResolvedUnitSystem {
  system: 'metric' | 'imperial';
  decidedBy: UnitSystemSource;
}

interface UnitPreferenceState {
  /** User's local preference: auto, metric, or imperial */
  unitPreference: UnitPreference;
  /** The engine's answer, null until the profile record has been read. */
  resolvedUnitSystem: ResolvedUnitSystem | null;
  isLoaded: boolean;

  // Actions
  initialise: () => Promise<void>;
  setUnitPreference: (pref: UnitPreference) => Promise<void>;
  /** Takes the unit system a profile record carries. */
  setResolvedFromProfile: (
    profile: { unitSystem?: string | null; unitSystemSource?: string | null } | null | undefined
  ) => void;
  /** Re-reads the engine's answer after the choice or the device system changed. */
  reset: () => Promise<void>;
}

/**
 * Detect metric preference from device locale.
 * Returns true for metric, false for imperial.
 *
 * The platform's measurement system comes first, since iOS lets it be set apart
 * from the region. The region list is the fallback where none is reported.
 */
function detectFromLocale(): boolean {
  try {
    const locales = getLocales();
    const locale = locales[0];
    const system = locale?.measurementSystem;
    if (system === 'metric') return true;
    if (system === 'us' || system === 'uk') return false;
    // Only US, Liberia, and Myanmar use imperial
    const imperialCountries = ['US', 'LR', 'MM'];
    return !imperialCountries.includes(locale?.regionCode || '');
  } catch {
    return true; // Default to metric
  }
}

export const useUnitPreference = create<UnitPreferenceState>((set) => ({
  unitPreference: 'auto',
  resolvedUnitSystem: null,
  isLoaded: false,

  initialise: async () => {
    try {
      const stored = await getSetting(UNIT_PREFERENCE_KEY);
      if (stored && ['auto', 'metric', 'imperial'].includes(stored)) {
        set({
          unitPreference: stored as UnitPreference,
          isLoaded: true,
        });
      } else {
        set({ isLoaded: true });
      }
    } catch {
      set({ isLoaded: true });
    }
    await publishDeviceUnitSystem();
    readResolved();
  },

  setUnitPreference: async (pref: UnitPreference) => {
    if ((await setSetting(UNIT_PREFERENCE_KEY, pref)) === false) return;
    set({ unitPreference: pref });
    readResolved();
  },

  setResolvedFromProfile: (profile) => {
    set({ resolvedUnitSystem: resolvedFrom(profile) });
  },

  reset: async () => {
    await publishDeviceUnitSystem();
    readResolved();
  },
}));

/** The device's system of measurement, which only the platform knows, for the engine to fall back on. */
function publishDeviceUnitSystem(): Promise<unknown> {
  return setSetting(DEVICE_UNIT_SYSTEM_KEY, detectFromLocale() ? 'metric' : 'imperial');
}

function resolvedFrom(
  profile: { unitSystem?: string | null; unitSystemSource?: string | null } | null | undefined
): ResolvedUnitSystem | null {
  const system = profile?.unitSystem;
  if (system !== 'metric' && system !== 'imperial') return null;
  const source = profile?.unitSystemSource;
  const decidedBy: UnitSystemSource =
    source === 'athlete' || source === 'intervals.icu' ? source : 'device';
  return { system, decidedBy };
}

/** Reads the engine's answer into the store, null when there is no profile record to carry it. */
function readResolved(): void {
  let profile = null;
  try {
    profile = settings.getAthleteProfile() ?? null;
  } catch {
    // The engine is not open: the store answers from the choice and the device.
  }
  useUnitPreference.getState().setResolvedFromProfile(profile);
}

/**
 * Resolve current unit preference to boolean.
 * For use in React components via useMetricSystem hook.
 *
 * The engine owns the resolution: the athlete's choice, else the intervals.icu
 * profile, else the device. Before the engine has answered (no profile record),
 * the choice and then the device answer here.
 */
export function resolveIsMetric(): boolean {
  const { unitPreference, resolvedUnitSystem } = useUnitPreference.getState();

  if (resolvedUnitSystem) return resolvedUnitSystem.system === 'metric';
  if (unitPreference === 'metric') return true;
  if (unitPreference === 'imperial') return false;
  return detectFromLocale();
}

/**
 * Get metric preference synchronously (for non-React contexts).
 */
export function getIsMetric(): boolean {
  return resolveIsMetric();
}

/**
 * Initialise unit preference (call during app startup).
 */
export async function initialiseUnitPreference(): Promise<void> {
  await useUnitPreference.getState().initialise();
}
