import { create } from 'zustand';

import {
  setRecentRecordingTypes,
  setRecordedRecordingTypes,
} from '@/features/recording/lib/lastRecordingType';
import { DEFAULT_AUTO_PAUSE_KMH } from '@/features/recording/lib/sportCategoryDetector';
import { getSetting, setSetting } from '@/shared/storage';
import { showWhileStoring } from '@/shared/storage/showWhileStoring';
import type { DataFieldType } from '../types';
import type { ActivityType } from '@/types';

import {
  capFields,
  chosenLayouts,
  fieldsForMode,
  layoutKey,
  placeFieldInSlot,
  type SuppliedMetric,
} from '../lib/dataFields';
import { parseRecordingType } from '../lib/recordingModes';

const STORAGE_KEY = 'veloq-recording-preferences';

/** GPS sampling presets: accuracy vs battery. Interval/distance mapping lives in lib/gpsConfig.ts. */
export type GpsAccuracyMode = 'high' | 'balanced' | 'batterySaver';

const DEFAULT_ACCURACY_REJECT_THRESHOLD_M = 30;
const DEFAULT_AUTO_PAUSE_DURATION_MS = 3000;

/** The range the athlete may set each recording threshold to, in its stored unit. */
export const ACCURACY_REJECT_BOUNDS_M = { min: 10, max: 100 } as const;
export const AUTO_PAUSE_DURATION_BOUNDS_MS = { min: 1000, max: 10_000 } as const;
export const AUTO_PAUSE_THRESHOLD_BOUNDS_KMH = { min: 0.5, max: 10 } as const;

const DEFAULT_AUTO_PAUSE_THRESHOLDS: Record<string, number> = DEFAULT_AUTO_PAUSE_KMH;

/** Kept beside the defaults so the Changed word cannot drift from them. */
export function fineTuningChanged(
  prefs: Pick<
    RecordingPreferencesState,
    'accuracyRejectThreshold' | 'autoPauseDurationMs' | 'autoPauseThresholds'
  >
): boolean {
  if (prefs.accuracyRejectThreshold !== DEFAULT_ACCURACY_REJECT_THRESHOLD_M) return true;
  if (prefs.autoPauseDurationMs !== DEFAULT_AUTO_PAUSE_DURATION_MS) return true;
  return Object.keys(DEFAULT_AUTO_PAUSE_THRESHOLDS).some(
    (sport) =>
      (prefs.autoPauseThresholds[sport] ?? DEFAULT_AUTO_PAUSE_THRESHOLDS[sport]) !==
      DEFAULT_AUTO_PAUSE_THRESHOLDS[sport]
  );
}

interface RecordingPreferencesState {
  recentActivityTypes: ActivityType[];
  /** Every distinct sport recorded, most recent first. The recents above are its first four. */
  recordedActivityTypes: ActivityType[];
  /**
   * Whether the Always location dialog has been put to the athlete. iOS shows it
   * once, so this is asked-not-granted: a denial must never lead to a second ask.
   */
  alwaysLocationAsked: boolean;
  /**
   * Whether the record screen has raised the Android notification dialog.
   * Android shows it twice at most, so the screen asks once and the notice it
   * draws offers the second ask by hand.
   */
  notificationsAsked: boolean;
  autoPauseEnabled: boolean;
  autoPauseThresholds: Record<string, number>;
  /** The layouts the athlete chose, by mode. A mode absent here shows its sport's default. */
  dataFields: Record<string, DataFieldType[]>;
  /** Whether the athlete collapsed the live map, by mode. A mode absent here shows it expanded. */
  mapCollapsed: Record<string, boolean>;
  /** Upload recordings to intervals.icu automatically on save. Off = save locally, upload manually from the library. */
  autoUploadEnabled: boolean;
  /**
   * Whether the athlete has answered where recordings go. The first ride saved to a
   * library that can upload asks once; any choice, the question or Settings, sets this.
   */
  autoUploadAsked: boolean;
  gpsAccuracyMode: GpsAccuracyMode;
  /** GPS points less accurate than this (metres) are discarded. */
  accuracyRejectThreshold: number;
  /** Time below the speed threshold before auto-pause triggers. */
  autoPauseDurationMs: number;
  keepAwakeEnabled: boolean;
  /** One-time Android battery-optimisation nudge was dismissed. */
  batteryOptDismissed: boolean;
  isLoaded: boolean;
  // Actions
  initialise: () => Promise<void>;
  addRecentType: (type: ActivityType) => void;
  setAutoPause: (enabled: boolean) => void;
  setAutoPauseThreshold: (sport: string, kmh: number) => void;
  setDataFields: (mode: string, fields: DataFieldType[]) => void;
  /**
   * Shows `field` in tile `index` of a mode, swapping with the tile that already
   * shows it. `sport` is the recording on screen, whose default the edit starts
   * from when its family has no chosen layout, and `supplied` the sensors that
   * default was made for. The layout is stored for the sport's family alone.
   */
  setSlotField: (
    mode: string,
    index: number,
    field: DataFieldType,
    sport?: ActivityType | null,
    supplied?: readonly SuppliedMetric[]
  ) => void;
  setMapCollapsed: (mode: string, collapsed: boolean) => void;
  /** Sets the upload default and marks the first-ride question answered. */
  /** False when the choice could not be stored, and the stored one is shown again. */
  setAutoUpload: (enabled: boolean) => Promise<boolean>;
  setGpsAccuracyMode: (mode: GpsAccuracyMode) => void;
  setAccuracyRejectThreshold: (metres: number) => void;
  setAutoPauseDuration: (ms: number) => void;
  setKeepAwake: (enabled: boolean) => void;
  dismissBatteryOptNudge: () => void;
  markAlwaysLocationAsked: () => void;
  markNotificationsAsked: () => void;
}

/** The sports in a stored list the recorder knows, in order, so a junk entry is not kept for good. */
function knownSports(stored: unknown): ActivityType[] {
  if (!Array.isArray(stored)) return [];
  return stored.flatMap((t: unknown) => {
    const sport = typeof t === 'string' ? parseRecordingType(t) : null;
    return sport === null ? [] : [sport];
  });
}

/** The collapse choices in a stored value, keeping only boolean entries. */
function collapsedModes(stored: unknown): Record<string, boolean> {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {};
  return Object.fromEntries(
    Object.entries(stored).filter(
      (entry): entry is [string, boolean] => typeof entry[1] === 'boolean'
    )
  );
}

export const useRecordingPreferences = create<RecordingPreferencesState>((set, get) => {
  /**
   * Show a change and store it. A refused write puts the stored values back,
   * and `restored` puts back whatever else followed them.
   */
  const keep = (
    change: Partial<RecordingPreferencesState>,
    restored?: (before: RecordingPreferencesState) => void
  ): Promise<boolean> => {
    const before = get();
    const keys = Object.keys(change) as (keyof RecordingPreferencesState)[];
    return showWhileStoring(
      () => set(change),
      () => persistPreferences(get()),
      () => {
        set(Object.fromEntries(keys.map((key) => [key, before[key]])));
        restored?.(before);
      }
    );
  };

  /**
   * A dialog that was raised stays raised: a refused write does not take the
   * flag back, or the screen that asks would raise it again at once.
   */
  const record = (change: Partial<RecordingPreferencesState>): void => {
    set(change);
    void persistPreferences(get());
  };

  return {
    recentActivityTypes: [],
    recordedActivityTypes: [],
    alwaysLocationAsked: false,
    notificationsAsked: false,
    autoPauseEnabled: true,
    autoPauseThresholds: { ...DEFAULT_AUTO_PAUSE_THRESHOLDS },
    dataFields: {},
    mapCollapsed: {},
    autoUploadEnabled: true,
    autoUploadAsked: false,
    gpsAccuracyMode: 'high',
    accuracyRejectThreshold: DEFAULT_ACCURACY_REJECT_THRESHOLD_M,
    autoPauseDurationMs: DEFAULT_AUTO_PAUSE_DURATION_MS,
    keepAwakeEnabled: true,
    batteryOptDismissed: false,
    isLoaded: false,

    initialise: async () => {
      try {
        const stored = await getSetting(STORAGE_KEY);
        if (stored) {
          const parsed = JSON.parse(stored) as Partial<RecordingPreferencesState>;
          const recentActivityTypes = knownSports(parsed.recentActivityTypes);
          const storedRecorded = knownSports(parsed.recordedActivityTypes);
          const recordedActivityTypes = [
            ...storedRecorded,
            ...recentActivityTypes.filter((t) => !storedRecorded.includes(t)),
          ];
          setRecentRecordingTypes(recentActivityTypes);
          setRecordedRecordingTypes(recordedActivityTypes);
          set({
            recentActivityTypes,
            recordedActivityTypes,
            autoPauseEnabled:
              typeof parsed.autoPauseEnabled === 'boolean' ? parsed.autoPauseEnabled : true,
            autoPauseThresholds:
              parsed.autoPauseThresholds &&
              typeof parsed.autoPauseThresholds === 'object' &&
              !Array.isArray(parsed.autoPauseThresholds)
                ? parsed.autoPauseThresholds
                : { ...DEFAULT_AUTO_PAUSE_THRESHOLDS },
            dataFields:
              parsed.dataFields &&
              typeof parsed.dataFields === 'object' &&
              !Array.isArray(parsed.dataFields)
                ? chosenLayouts(parsed.dataFields)
                : {},
            mapCollapsed: collapsedModes(parsed.mapCollapsed),
            autoUploadEnabled:
              typeof parsed.autoUploadEnabled === 'boolean' ? parsed.autoUploadEnabled : true,
            autoUploadAsked:
              typeof parsed.autoUploadAsked === 'boolean' ? parsed.autoUploadAsked : false,
            gpsAccuracyMode:
              parsed.gpsAccuracyMode === 'balanced' || parsed.gpsAccuracyMode === 'batterySaver'
                ? parsed.gpsAccuracyMode
                : 'high',
            accuracyRejectThreshold:
              typeof parsed.accuracyRejectThreshold === 'number' &&
              Number.isFinite(parsed.accuracyRejectThreshold)
                ? parsed.accuracyRejectThreshold
                : DEFAULT_ACCURACY_REJECT_THRESHOLD_M,
            autoPauseDurationMs:
              typeof parsed.autoPauseDurationMs === 'number' &&
              Number.isFinite(parsed.autoPauseDurationMs)
                ? parsed.autoPauseDurationMs
                : DEFAULT_AUTO_PAUSE_DURATION_MS,
            keepAwakeEnabled:
              typeof parsed.keepAwakeEnabled === 'boolean' ? parsed.keepAwakeEnabled : true,
            batteryOptDismissed:
              typeof parsed.batteryOptDismissed === 'boolean' ? parsed.batteryOptDismissed : false,
            alwaysLocationAsked:
              typeof parsed.alwaysLocationAsked === 'boolean' ? parsed.alwaysLocationAsked : false,
            notificationsAsked:
              typeof parsed.notificationsAsked === 'boolean' ? parsed.notificationsAsked : false,
            isLoaded: true,
          });
        } else {
          set({ isLoaded: true });
        }
      } catch {
        if (__DEV__) {
          console.warn('[RecordingPreferences] Failed to initialise');
        }
        set({ isLoaded: true });
      }
    },

    addRecentType: (type) => {
      if (parseRecordingType(type) === null) return;
      const state = get();
      const filtered = state.recentActivityTypes.filter((t) => t !== type);
      const updated = [type, ...filtered].slice(0, 4);
      const recorded = [type, ...state.recordedActivityTypes.filter((t) => t !== type)];
      setRecentRecordingTypes(updated);
      setRecordedRecordingTypes(recorded);
      void keep({ recentActivityTypes: updated, recordedActivityTypes: recorded }, (before) => {
        setRecentRecordingTypes(before.recentActivityTypes);
        setRecordedRecordingTypes(before.recordedActivityTypes);
      });
    },

    markAlwaysLocationAsked: () => {
      if (!get().alwaysLocationAsked) record({ alwaysLocationAsked: true });
    },

    markNotificationsAsked: () => {
      if (!get().notificationsAsked) record({ notificationsAsked: true });
    },

    setAutoPause: (enabled) => {
      void keep({ autoPauseEnabled: enabled });
    },

    setAutoPauseThreshold: (sport, kmh) => {
      if (!Number.isFinite(kmh) || kmh < 0) return;
      void keep({ autoPauseThresholds: { ...get().autoPauseThresholds, [sport]: kmh } });
    },

    setDataFields: (mode, fields) => {
      void keep({ dataFields: { ...get().dataFields, [mode]: capFields(fields) } });
    },

    setSlotField: (mode, index, field, sport, supplied) => {
      const { dataFields } = get();
      const current = fieldsForMode(dataFields, mode, sport, supplied);
      const next = placeFieldInSlot(current, index, field);
      if (next !== current) {
        void keep({ dataFields: { ...dataFields, [layoutKey(mode, sport)]: next } });
      }
    },

    setMapCollapsed: (mode, collapsed) => {
      const { mapCollapsed } = get();
      if ((mapCollapsed[mode] ?? false) === collapsed) return;
      void keep({ mapCollapsed: { ...mapCollapsed, [mode]: collapsed } });
    },

    // The engine decides where a ride goes from the stored value, so a refusal shows that one.
    setAutoUpload: (enabled) => keep({ autoUploadEnabled: enabled, autoUploadAsked: true }),

    setGpsAccuracyMode: (mode) => {
      void keep({ gpsAccuracyMode: mode });
    },

    setAccuracyRejectThreshold: (metres) => {
      if (
        !Number.isFinite(metres) ||
        metres < ACCURACY_REJECT_BOUNDS_M.min ||
        metres > ACCURACY_REJECT_BOUNDS_M.max
      ) {
        return;
      }
      void keep({ accuracyRejectThreshold: metres });
    },

    setAutoPauseDuration: (ms) => {
      if (
        !Number.isFinite(ms) ||
        ms < AUTO_PAUSE_DURATION_BOUNDS_MS.min ||
        ms > AUTO_PAUSE_DURATION_BOUNDS_MS.max
      ) {
        return;
      }
      void keep({ autoPauseDurationMs: ms });
    },

    setKeepAwake: (enabled) => {
      void keep({ keepAwakeEnabled: enabled });
    },

    dismissBatteryOptNudge: () => {
      void keep({ batteryOptDismissed: true });
    },
  };
});

async function persistPreferences(state: Partial<RecordingPreferencesState>): Promise<boolean> {
  try {
    const data = {
      recentActivityTypes: state.recentActivityTypes,
      recordedActivityTypes: state.recordedActivityTypes,
      autoPauseEnabled: state.autoPauseEnabled,
      autoPauseThresholds: state.autoPauseThresholds,
      dataFields: state.dataFields,
      mapCollapsed: state.mapCollapsed,
      autoUploadEnabled: state.autoUploadEnabled,
      autoUploadAsked: state.autoUploadAsked,
      gpsAccuracyMode: state.gpsAccuracyMode,
      accuracyRejectThreshold: state.accuracyRejectThreshold,
      autoPauseDurationMs: state.autoPauseDurationMs,
      keepAwakeEnabled: state.keepAwakeEnabled,
      batteryOptDismissed: state.batteryOptDismissed,
      alwaysLocationAsked: state.alwaysLocationAsked,
      notificationsAsked: state.notificationsAsked,
    };
    return (await setSetting(STORAGE_KEY, JSON.stringify(data))) !== false;
  } catch {
    if (__DEV__) {
      console.warn('[RecordingPreferences] Failed to persist');
    }
    return false;
  }
}

export async function initialiseRecordingPreferences(): Promise<void> {
  await useRecordingPreferences.getState().initialise();
}
