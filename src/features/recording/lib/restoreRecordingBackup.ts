import type { RoutePath } from '@/shared/app/navigation';
import { recordingOwnerId } from '@/features/recording/lib/recordingOwner';
import { useRecordingStore, streamTotals } from '../stores/RecordingStore';
import { useRecordingLiveStore } from '../stores/RecordingLiveStore';
import { clearRecordingBackup, loadRecordingBackup } from './storage/recordingBackup';
import { holdsRecordedActivity } from './storage/recordingLibrary';
import { sessionReturnRoute } from './sessionReturnRoute';
import { readWorkoutFollow } from './planFollow';
import type { RecordingBackup } from '../types';

/**
 * Restore the whole ride in one `setState`, so the session listener's first
 * backup is the ride and never an empty one. The athlete's Resume reopens a
 * live ride paused, with the gap since the last save credited as paused time.
 * A ride auto-pause paused stays auto-paused on every path, so it resumes
 * when the rider sets off; one paused by hand, or saved recording, comes back
 * paused by hand. A headless location batch keeps a recording ride recording, because the
 * rider was moving and the batch's fixes carry their own timestamps, and
 * reopens a paused ride's pause at the last save.
 */
export function restoreRecordingBackup(
  backup: RecordingBackup,
  { headless = false }: { headless?: boolean } = {}
): RoutePath | null {
  const now = Date.now();
  const stopped = backup.status === 'stopped';
  const live = headless && !stopped;
  const status = stopped ? 'stopped' : live ? backup.status : 'paused';
  let pause: Partial<ReturnType<typeof useRecordingStore.getState>>;
  if (stopped) {
    pause = {
      pausedDuration: backup.pausedDuration,
      pauseIntervals: backup.pauseIntervals ?? [],
      _pauseStart: null,
    };
  } else if (live) {
    pause = {
      pausedDuration: backup.pausedDuration,
      pauseIntervals: backup.pauseIntervals ?? [],
      _pauseStart: backup.status === 'paused' ? backup.savedAt : null,
    };
  } else {
    pause = {
      pausedDuration: backup.pausedDuration + Math.max(0, now - backup.savedAt),
      pauseIntervals: [
        ...(backup.pauseIntervals ?? []),
        {
          start: (backup.savedAt - backup.startTime) / 1000,
          end: (Math.max(now, backup.savedAt) - backup.startTime) / 1000,
        },
      ],
      _pauseStart: now,
    };
  }
  // Before the store, whose status change starts the session that reads it.
  const liveStore = useRecordingLiveStore.getState();
  liveStore.setAutoPaused(!stopped && backup.status === 'paused' && backup.autoPaused === true);
  if (backup.routeChoice) {
    liveStore.setRouteChoice(backup.routeChoice.activityType, backup.routeChoice.routeId);
  } else liveStore.clearRouteChoice();
  useRecordingStore.setState({
    activityType: backup.activityType,
    athleteId: backup.athleteId ?? null,
    mode: backup.mode,
    pairedEventId: backup.pairedEventId ?? null,
    lineId: typeof backup.lineId === 'string' ? backup.lineId : null,
    // The plan comes back as it was frozen, never re-read from a calendar that
    // may have changed since, and the gap credited as paused keeps its step.
    workout: readWorkoutFollow(backup.workout),
    savedToLibrary: false,
    review: stopped ? (backup.review ?? null) : null,
    sessionId: backup.sessionId,
    startTime: backup.startTime,
    fixClock: { offset: backup.fixClockOffset ?? 0, pending: null, step: null },
    stopTime: stopped ? (backup.stopTime ?? backup.savedAt) : null,
    ...pause,
    streams: backup.streams,
    totals: streamTotals(backup.streams),
    laps: backup.laps,
    status,
    latestSensor: { heartrate: null, power: null, cadence: null, speed: null },
    rawSpeed: null,
    _lastRawFix: null,
    _rejectedFixes: [],
    // A ride still in progress that the foreground brings back was not watched while the app was
    // dead, so its first fix starts a new stretch rather than measuring from the last sample.
    _anchorNextFix: !live && !stopped,
  });
  return sessionReturnRoute(useRecordingStore.getState());
}

/**
 * Whether the library already holds this stopped ride, so that reopening it
 * would save it a second time. A resumed ride spans other rides recorded
 * meanwhile, so the match is the ride's own start or one of its sample times,
 * which is where a trimmed save starts. A library that cannot be read
 * holds nothing, and the backup is kept.
 */
export function libraryHoldsRide(backup: RecordingBackup): boolean {
  if (backup.status !== 'stopped') return false;
  try {
    return holdsRecordedActivity(backup.startTime, backup.streams.time);
  } catch {
    return false;
  }
}

/**
 * A backup whose ride the library holds outlived its save, and is deleted
 * rather than reopened. True when it was.
 */
export async function settleSavedBackup(backup: RecordingBackup): Promise<boolean> {
  if (!libraryHoldsRide(backup)) return false;
  await clearRecordingBackup(backup.athleteId ?? null, backup);
  return true;
}

/**
 * The athlete's Resume. The load is async, so a session started meanwhile
 * owns the store and the backup file, and restoring over it would replace
 * that ride. Null when there is nothing to resume.
 */
export async function resumeRecordingBackup(): Promise<RoutePath | null> {
  const backup = await loadRecordingBackup();
  if (!backup) return null;
  if (backup.athleteId !== (recordingOwnerId() ?? undefined)) return null;
  if (await settleSavedBackup(backup)) return null;
  if (backup.athleteId !== (recordingOwnerId() ?? undefined)) return null;
  if (useRecordingStore.getState().status !== 'idle') return null;
  return restoreRecordingBackup(backup);
}
