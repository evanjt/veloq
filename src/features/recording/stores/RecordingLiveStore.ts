import { create } from 'zustand';
import type { FfiRouteFollow, FfiRouteTurn } from 'veloqrs';

/** A course is taken only from a fix moving faster than this, in metres per second. */
export const MIN_COURSE_SPEED_MPS = 1;

/** How long a course is held through fixes that carry none, counted from the fix it came from. */
export const HEADING_HOLD_MS = 10_000;

/**
 * Live values the recording session produces and the screen only displays.
 * They are not part of the recorded activity, so they live beside the
 * recording store rather than in it, and they survive the screen unmounting
 * because the session that writes them does.
 */
interface RecordingLiveState {
  currentLocation: { latitude: number; longitude: number } | null;
  accuracy: number | null;
  /**
   * Course over ground in degrees from north, from the last moving fix that carried one and held
   * for HEADING_HOLD_MS. Null when none is held.
   */
  heading: number | null;
  /** Wall time the held heading was taken from its fix, null when no heading is held. */
  headingTakenAt: number | null;
  /** Wall time of the last location callback, any accuracy. Null before the first fix. */
  lastFixAt: number | null;
  /**
   * The fix the entry screen held when Start was tapped, carried in memory so
   * the live map opens on it rather than on the world. Never written to a backup.
   */
  entryFix: { latitude: number; longitude: number } | null;
  setEntryFix: (fix: { latitude: number; longitude: number } | null) => void;
  /** True while the pause was taken by the auto-pause detector, not the rider. */
  autoPaused: boolean;
  /**
   * True when the foreground service the ride needs to keep recording off
   * screen was refused. The ride still records while the screen is up, so this
   * is a warning and not a failure, but it does not clear on the next fix the
   * way a signal warning does: fixes keep arriving in the foreground, which is
   * exactly the state that hides the problem.
   */
  backgroundTrackingFailed: boolean;
  /**
   * Crash-backup writes that failed in a row, cleared by the next one that
   * lands. The last good backup survives a failure but stops following the
   * ride, so a kill loses everything since it.
   */
  backupFailures: number;
  /** The saved route the athlete chose for a sport; a null routeId is "no route". */
  routeChoice: { activityType: string; routeId: string | null } | null;
  /**
   * The latest placement of a fix on the followed route, or null while no route is
   * followed or no fix has been placed on it yet.
   */
  guidance: FfiRouteFollow | null;
  setGuidance: (guidance: FfiRouteFollow | null) => void;
  /**
   * The turns on the followed line, from the engine once per choice; empty while no route is
   * followed.
   */
  routeTurns: FfiRouteTurn[];
  setRouteTurns: (turns: FfiRouteTurn[]) => void;
  setRouteChoice: (activityType: string, routeId: string | null) => void;
  clearRouteChoice: () => void;
  setFix: (
    location: { latitude: number; longitude: number },
    accuracy: number | null,
    course?: number | null,
    speed?: number | null
  ) => void;
  setAutoPaused: (autoPaused: boolean) => void;
  setBackgroundTrackingFailed: (failed: boolean) => void;
  recordBackupWrite: (saved: boolean) => void;
  reset: () => void;
}

export const useRecordingLiveStore = create<RecordingLiveState>((set) => ({
  currentLocation: null,
  accuracy: null,
  heading: null,
  headingTakenAt: null,
  lastFixAt: null,
  entryFix: null,
  autoPaused: false,
  backgroundTrackingFailed: false,
  backupFailures: 0,
  routeChoice: null,
  guidance: null,
  routeTurns: [],

  setEntryFix: (entryFix) => set({ entryFix }),

  setGuidance: (guidance) => set({ guidance }),

  setRouteTurns: (routeTurns) => set({ routeTurns }),

  setRouteChoice: (activityType, routeId) => set({ routeChoice: { activityType, routeId } }),

  clearRouteChoice: () => set({ routeChoice: null }),

  setFix: (location, accuracy, course = null, speed = null) =>
    set((state) => {
      const now = Date.now();
      if (course !== null && course >= 0 && speed !== null && speed > MIN_COURSE_SPEED_MPS) {
        return {
          currentLocation: location,
          accuracy,
          heading: course,
          headingTakenAt: now,
          lastFixAt: now,
        };
      }
      const held =
        state.heading !== null &&
        state.headingTakenAt !== null &&
        now - state.headingTakenAt <= HEADING_HOLD_MS;
      return {
        currentLocation: location,
        accuracy,
        heading: held ? state.heading : null,
        headingTakenAt: held ? state.headingTakenAt : null,
        lastFixAt: now,
      };
    }),

  setAutoPaused: (autoPaused) => set({ autoPaused }),

  setBackgroundTrackingFailed: (backgroundTrackingFailed) => set({ backgroundTrackingFailed }),

  recordBackupWrite: (saved) =>
    set((state) => ({ backupFailures: saved ? 0 : state.backupFailures + 1 })),

  reset: () =>
    set({
      currentLocation: null,
      accuracy: null,
      heading: null,
      headingTakenAt: null,
      lastFixAt: null,
      entryFix: null,
      autoPaused: false,
      backgroundTrackingFailed: false,
      backupFailures: 0,
      routeChoice: null,
      guidance: null,
      routeTurns: [],
    }),
}));
