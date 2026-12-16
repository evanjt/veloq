import {
  useCallback,
  useEffect,
  useSyncExternalStore,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import { setSetting } from '@/shared/storage';
import { showWhileStoring } from '@/shared/storage/showWhileStoring';
import type { TerrainCamera } from '@/features/maps';
import {
  deleteCameraOverride,
  getCameraOverridesSnapshot,
  setCameraOverride,
  subscribeCameraOverrides,
} from '@/features/maps/light';
import type { ActivityMapOverride } from '../lib/mapPreferencesStorage';

const ACTIVITY_OVERRIDES_KEY = 'veloq-map-activity-overrides';

/** An activity's 3D choice and saved camera, as they stood before a capture. */
export interface ActivityCameraState {
  terrain3D: boolean | undefined;
  camera: TerrainCamera | undefined;
}

/** Each mounted provider's way to drop the overrides it holds. */
const overrideForgetters = new Set<() => void>();

/** Drop the overrides held by every mounted provider. */
export function forgetHeldOverrides(): void {
  for (const forget of overrideForgetters) forget();
}

interface ActivityMapOverridesInput {
  activityOverrides: Record<string, ActivityMapOverride>;
  setActivityOverrides: Dispatch<SetStateAction<Record<string, ActivityMapOverride>>>;
  /** True once a read of the stored values has succeeded; a write before then is refused. */
  readSucceeded: MutableRefObject<boolean>;
  loadStored: () => Promise<void>;
}

/** The per-activity override and saved camera callbacks over the provider's held overrides. */
export function useActivityMapOverrides({
  activityOverrides,
  setActivityOverrides,
  readSucceeded,
  loadStored,
}: ActivityMapOverridesInput) {
  useEffect(() => {
    const forget = () => setActivityOverrides({});
    overrideForgetters.add(forget);
    return () => {
      overrideForgetters.delete(forget);
    };
  }, [setActivityOverrides]);

  // Save activity overrides to storage
  const saveActivityOverrides = useCallback(
    async (
      overrides: Record<string, ActivityMapOverride>,
      stored: Record<string, ActivityMapOverride>
    ) => {
      if (!readSucceeded.current) {
        await loadStored();
        return;
      }
      await showWhileStoring(
        () => {},
        () => setSetting(ACTIVITY_OVERRIDES_KEY, JSON.stringify(overrides)),
        () => setActivityOverrides(stored)
      );
    },
    [loadStored, readSucceeded, setActivityOverrides]
  );

  // Set per-activity map override
  const setActivityOverride = useCallback(
    async (activityId: string, override: ActivityMapOverride) => {
      setActivityOverrides((prev) => {
        const existing = prev[activityId] ?? {};
        const merged = { ...existing, ...override };
        const next = { ...prev, [activityId]: merged };
        saveActivityOverrides(next, prev).catch((error) => {
          if (__DEV__) {
            console.warn('[MapPreferences] Failed to persist activity override:', error);
          }
        });
        return next;
      });
    },
    [saveActivityOverrides, setActivityOverrides]
  );

  // Clear per-activity map override, the saved camera with it
  const clearActivityOverride = useCallback(
    async (activityId: string) => {
      setActivityOverrides((prev) => {
        const next = { ...prev };
        delete next[activityId];
        saveActivityOverrides(next, prev).catch((error) => {
          if (__DEV__) {
            console.warn('[MapPreferences] Failed to persist activity override removal:', error);
          }
        });
        return next;
      });
      await deleteCameraOverride(activityId);
    },
    [saveActivityOverrides, setActivityOverrides]
  );

  // A saved camera is a 3D render of the activity, so the camera and the mode
  // are written together and a capture never leaves the activity drawn flat.
  const captureActivityCamera = useCallback(
    (activityId: string, camera: TerrainCamera) => {
      setActivityOverride(activityId, { terrain3D: true });
      void setCameraOverride(activityId, camera);
    },
    [setActivityOverride]
  );

  // Undo of a capture: the mode and the camera go back to what they were.
  const restoreActivityCamera = useCallback(
    (activityId: string, previous: ActivityCameraState) => {
      setActivityOverrides((prev) => {
        const entry: ActivityMapOverride = { ...prev[activityId] };
        if (previous.terrain3D === undefined) delete entry.terrain3D;
        else entry.terrain3D = previous.terrain3D;
        const next = { ...prev };
        if (entry.style === undefined && entry.terrain3D === undefined) {
          delete next[activityId];
        } else {
          next[activityId] = entry;
        }
        saveActivityOverrides(next, prev).catch((error) => {
          if (__DEV__) {
            console.warn('[MapPreferences] Failed to persist activity override:', error);
          }
        });
        return next;
      });
      void (previous.camera
        ? setCameraOverride(activityId, previous.camera)
        : deleteCameraOverride(activityId));
    },
    [saveActivityOverrides, setActivityOverrides]
  );

  const cameras = useSyncExternalStore(subscribeCameraOverrides, getCameraOverridesSnapshot);
  const getActivityCamera = useCallback(
    (activityId: string): TerrainCamera | undefined => cameras.get(activityId),
    [cameras]
  );

  // Check if an activity has a per-activity override
  const hasActivityOverride = useCallback(
    (activityId: string): boolean => {
      return activityId in activityOverrides;
    },
    [activityOverrides]
  );

  // Get the override for an activity (if any)
  const getActivityOverride = useCallback(
    (activityId: string): ActivityMapOverride | undefined => {
      return activityOverrides[activityId];
    },
    [activityOverrides]
  );

  return {
    setActivityOverride,
    clearActivityOverride,
    captureActivityCamera,
    restoreActivityCamera,
    getActivityCamera,
    hasActivityOverride,
    getActivityOverride,
  };
}
