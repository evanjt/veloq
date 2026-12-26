import type { TFunction } from 'i18next';
import { FfiUploadOutcome, type FfiLoggedStep, type FfiUploadResult } from 'veloqrs';

import { rebaseLaps, rebaseSteps } from '@/features/recording/lib/savedLaps';
import { stepSpans, type FollowState } from '@/features/recording/lib/planFollow';
import {
  planWrite,
  sentEventId,
  startedFrom,
  type PlanAnswer,
  type PlanWrite,
} from '@/features/recording/lib/planAnswer';
import { debug } from '@/shared/debug/debug';
import { engineErrorKey } from '@/shared/native/engineError';
import type { PauseInterval } from '@/features/recording/lib/pausedTime';
import type { RecordingLibraryEntry, RecordingStreams, RecordingLap } from '../types';
import type { ActivityType } from '@/types';
import type { SaveRecordingParams } from '@/features/recording/lib/storage/recordingLibrary';

const log = debug.create('Upload');

/** What the recording store holds about the session being reviewed. */
export interface ReviewSessionSnapshot {
  athleteId: string | null;
  /** Names the ride; `startTime` follows the phone clock being set while it records. */
  sessionId: number | null;
  startTime: number | null;
  stopTime: number | null;
  /** Every sample the ride took, whatever the save trims. */
  streams: { time: readonly number[] };
  status: string;
  mode: string | null;
  savedToLibrary: boolean;
  pauseIntervals: PauseInterval[];
}

/** What the review screen has on show: the numbers, the name and the trim. */
export interface ReviewedRecording {
  isManual: boolean;
  type: ActivityType;
  name: string;
  /** The athlete changed the name field, rather than leaving the suggestion. */
  nameTyped?: boolean;
  summary: {
    duration: number;
    distance: number;
    avgHeartrate: number | null;
    elevationGain: number;
  };
  notes: string;
  startTime: number | null;
  pausedSecondsInWindow: number;
  laps: RecordingLap[];
  /** The received event the recording started from. */
  pairedEventId: number | null;
  /** The week plan line the recording started from. */
  lineId?: string | null | undefined;
  /** The entry the athlete chose in the review, when it is not the one started from. */
  planAnswer?: PlanAnswer | null | undefined;
  getTrimmedStreams: () => RecordingStreams;
  trimStartIndex: number;
  canTrim: boolean;
}

/** Where a ride may go once it is saved: the answer the upload step is judged on. */
interface UploadPolicy {
  uploadable: boolean;
  /** The source has nowhere to send a ride. */
  staysOnDevice: boolean;
  /** The athlete took this ride past the missing-scope warning. */
  withoutScope: boolean;
  /** The library holds a Garmin account, which words the notice for a ride kept here. */
  garmin: boolean;
}

export type ReviewSaveEffects = {
  t: TFunction;
  readSession: () => ReviewSessionSnapshot;
  isAuthenticated: () => boolean;
  ownerId: () => string | null;
  isMounted: () => boolean;
  /** The library entry created on the first attempt; retries reuse it. */
  savedEntry: { current: RecordingLibraryEntry | null };
  uploadPolicy: () => UploadPolicy;
  /** Whether the athlete has answered where recordings go. */
  autoUploadAsked: () => boolean;
  /** Asks where recordings go and resolves with the answer. */
  askAutoUpload: () => Promise<boolean>;
  /** Resolves once the engine holds the answer, since the destination is read from it. */
  /** Resolves false when the answer could not be stored. */
  setAutoUpload: (enabled: boolean) => void | Promise<boolean | void>;

  markSavedToLibrary: (owner: string, sessionId: number) => void;
  resetSession: () => void;
  clearBackup: (owner: string, sessionId: number) => Promise<void>;
  libraryHolds: (startTime: number, sampleTimes: readonly number[]) => boolean;
  writeFit: (params: {
    activityType: ActivityType;
    startTime: Date;
    streams: RecordingStreams;
    laps: readonly RecordingLap[];
    pausedTimeSeconds: number;
  }) => ArrayBuffer;
  saveRecording: (params: SaveRecordingParams) => Promise<RecordingLibraryEntry | null>;
  writeProvisionalActivity: (entry: RecordingLibraryEntry) => Promise<string | null>;
  /** The key a recording is written under before any join: its own, never the row it joined. */
  ownActivityId: (recordingId: string) => string;
  attachEngineActivity: (
    id: string,
    engineActivityId: string
  ) => Promise<RecordingLibraryEntry | null>;
  /** Writes the saved activity's plan answer, in the engine and with no network. Throws when the entry is gone. */
  assignPlanEntry: (engineActivityId: string, write: PlanWrite) => void;
  /** The plan the ride followed, brought up to its stop, or null when it followed none. */
  followedPlan: () => FollowState | null;
  /** Keeps when each followed step began and ended with the saved activity. */
  storeStepLog: (engineActivityId: string, steps: FfiLoggedStep[]) => void;
  uploadNow: (id: string) => Promise<FfiUploadResult>;
  isDeviceLowOnSpace: () => Promise<boolean>;
  isOAuthConfigured: () => boolean;
  haptic: () => void;
  invalidateActivities: () => void;
  requestSyncRefresh: () => void;

  /** Settles the review: a notice naming where the ride went, then home. */
  finish: (message: string | null, stillCurrent: () => boolean) => void;
  begin: () => void;
  setUploading: (uploading: boolean) => void;
  setError: (message: string) => void;
  setErrorDetail: (detail: string | null) => void;
  setKept: (entry: RecordingLibraryEntry) => void;
  setCanRetry: (canRetry: boolean) => void;
  setLowStorage: (short: boolean) => void;
  setShowPermissionFix: (show: boolean) => void;
};

const SAVED_LOCALLY_FALLBACK =
  'Activity saved on this device. Upload it any time from My recordings.';

/**
 * Whether the library already holds this stopped ride, matched on its own start
 * and sample times, never on a window another activity may share. A library that cannot
 * be read holds nothing: the ride is saved rather than dropped on a failed read.
 */
function libraryHoldsStoppedRide(
  session: { startTime: number | null; streams: { time: readonly number[] } },
  effects: ReviewSaveEffects
) {
  if (session.startTime === null) return false;
  try {
    return effects.libraryHolds(session.startTime, session.streams.time);
  } catch {
    return false;
  }
}

/**
 * Saves a reviewed recording library-first, then uploads it when allowed.
 * The library holds the ride before its backup is cleared, and a save that
 * fails leaves the backup where it is.
 */
export async function saveReviewedRecording(
  review: ReviewedRecording,
  effects: ReviewSaveEffects
): Promise<void> {
  const {
    isManual,
    type,
    name,
    nameTyped = false,
    summary,
    notes,
    startTime,
    pausedSecondsInWindow,
    laps,
    pairedEventId,
    lineId,
    planAnswer,
    getTrimmedStreams,
    trimStartIndex,
    canTrim,
  } = review;
  // The number goes to the source only while the entry answered is the event started from.
  const sentEvent = sentEventId(planAnswer, pairedEventId, lineId);
  const { t, savedEntry, finish } = effects;
  const session = effects.readSession();
  const owner = session.athleteId;
  const sessionId = session.sessionId;
  const requiredStatus = isManual ? 'recording' : 'stopped';
  const stillCurrent = () => {
    const current = effects.readSession();
    return (
      !!owner &&
      sessionId !== null &&
      effects.isAuthenticated() &&
      effects.ownerId() === owner &&
      current.athleteId === owner &&
      current.sessionId === sessionId &&
      current.status === requiredStatus &&
      (isManual ? current.mode === 'manual' : !!current.mode && current.mode !== 'manual')
    );
  };
  if (!owner || sessionId === null || !stillCurrent()) return;
  // A review opened on a ride the library already holds, where only this
  // screen's own entry may retry the upload. The ride is saved, so the review
  // settles it rather than offering a Save that does nothing.
  if (!savedEntry.current && session.savedToLibrary) {
    finish(t('recording.savedLocally', SAVED_LOCALLY_FALLBACK), stillCurrent);
    return;
  }
  // The library holds the ride from here, whatever became of the session
  // meanwhile. A sign-out that held it in the gap would otherwise leave a
  // backup that reopens it for a second save.
  const settleSaved = async (clearBackup: boolean) => {
    effects.markSavedToLibrary(owner, sessionId);
    if (clearBackup) await effects.clearBackup(owner, sessionId);
  };
  // A review left while this save was in flight has already run its unmount
  // settle, before the library held the ride, so the save settles it at the end.
  const settleIfLeft = () => {
    if (effects.isMounted()) return;
    const current = effects.readSession();
    if (
      current.status === 'stopped' &&
      current.savedToLibrary &&
      current.athleteId === owner &&
      current.sessionId === sessionId
    )
      effects.resetSession();
  };
  // The library did not take the ride. A short device is named with where
  // to free space, since a retry fails the same way until space is freed.
  const failSave = async () => {
    const short = await effects.isDeviceLowOnSpace();
    effects.setError(
      short
        ? t('recording.saveErrorNoSpace')
        : t('recording.saveError', 'Could not save activity. Please try again.')
    );
    effects.setLowStorage(short);
    effects.setCanRetry(true);
    effects.setUploading(false);
  };
  try {
    let policy = effects.uploadPolicy();
    // The first ride saved to a library that can upload asks where recordings go, and the
    // answer governs this ride as well. A library with nowhere to send a ride is never asked,
    // nor is a ride recorded past the missing scope, which cannot upload whatever the answer.
    if (!policy.staysOnDevice && !policy.withoutScope && !effects.autoUploadAsked()) {
      const enabled = await effects.askAutoUpload();
      const stored = await effects.setAutoUpload(enabled);
      if (!stillCurrent()) return;
      policy = effects.uploadPolicy();
      // An unstored "keep" leaves the engine answering "upload", and the athlete said no.
      if (stored === false && !enabled) policy = { ...policy, uploadable: false };
    }
    effects.begin();
    const { uploadable, staysOnDevice, withoutScope, garmin } = policy;

    if (!savedEntry.current && isManual) {
      // A manual entry is a row like any other: saved first, posted second,
      // and drained by the same queue. It used to await the network and treat
      // the answer as the save, so offline it existed nowhere at all.
      const manualStart = startTime ?? Date.now();
      const entry = await effects.saveRecording({
        manualEntry: {
          sport: type,
          name,
          startTime: manualStart,
          // The wall clock the athlete read, as the engine posts it.
          utcOffsetSeconds: -new Date(manualStart).getTimezoneOffset() * 60,
          elapsedSeconds: summary.duration,
          ...(summary.distance > 0 && { distanceMeters: summary.distance }),
          ...(summary.avgHeartrate != null && { avgHeartrate: summary.avgHeartrate }),
          ...(notes && { description: notes }),
          trainer: false,
          commute: false,
        },
        activityType: type,
        name,
        nameTyped,
        startTime: manualStart,
        durationSeconds: summary.duration,
        distanceMeters: summary.distance,
        elevationGain: summary.elevationGain,
        avgHeartrate: summary.avgHeartrate,
        pairedEventId: sentEvent,
        notes,
        uploadStatus: uploadable ? 'pending' : 'localOnly',
        ownerId: owner,
      });
      if (entry) await settleSaved(false);
      if (!stillCurrent()) {
        effects.setUploading(false);
        return;
      }
      if (!entry) {
        await failSave();
        return;
      }
      savedEntry.current = entry;
      effects.haptic();
      // No streams, so no track and no detection: the row is the metadata the
      // feed and the week read.
      const engineActivityId = await effects.writeProvisionalActivity(entry);
      if (!stillCurrent()) {
        effects.setUploading(false);
        return;
      }
      if (engineActivityId) {
        savedEntry.current = (await effects.attachEngineActivity(entry.id, engineActivityId)) ?? {
          ...entry,
          engineActivityId,
        };
      }
    }

    if (!savedEntry.current && startTime !== null && libraryHoldsStoppedRide(session, effects)) {
      // A backup offered while the library could not be read, whose ride was
      // saved before the process died. Writing it again would duplicate it.
      await settleSaved(true);
      effects.setUploading(false);
      finish(t('recording.savedLocally', SAVED_LOCALLY_FALLBACK), stillCurrent);
      return;
    }

    if (!savedEntry.current) {
      // Rebase trimmed time/distance to the trim window: the FIT start time
      // absorbs the offset, so record timestamps and cumulative distance
      // must start at zero or the offset would be double-counted.
      const sliced = getTrimmedStreams();
      const timeBase = canTrim ? (sliced.time[0] ?? 0) : 0;
      const distBase = canTrim ? (sliced.distance[0] ?? 0) : 0;
      const trimmedStreams =
        timeBase > 0 || distBase > 0
          ? {
              ...sliced,
              time: sliced.time.map((tv) => tv - timeBase),
              distance: sliced.distance.map((d) => d - distBase),
            }
          : sliced;
      // A recording with no start time is a state the FIT writer has no
      // answer for. Falling back to now keeps the file valid; the arithmetic
      // on a null would have dated it to 1970.
      const adjustedStart = new Date((startTime ?? Date.now()) + timeBase * 1000); // true-instant: a device-clock start in milliseconds
      const fitBuffer = effects.writeFit({
        activityType: type,
        startTime: adjustedStart,
        streams: trimmedStreams,
        // Laps are on the store's clock and indices, the records on the window's.
        laps: rebaseLaps(laps, trimmedStreams, timeBase, trimStartIndex, session.pauseIntervals),
        pausedTimeSeconds: pausedSecondsInWindow,
      });
      if (!stillCurrent()) {
        effects.setUploading(false);
        return;
      }

      const entry = await effects.saveRecording({
        fitBuffer,
        activityType: type,
        name,
        nameTyped,
        startTime: adjustedStart.getTime(),
        durationSeconds: summary.duration,
        distanceMeters: summary.distance,
        elevationGain: summary.elevationGain,
        avgHeartrate: summary.avgHeartrate,
        pairedEventId: sentEvent,
        notes,
        uploadStatus: uploadable ? 'pending' : 'localOnly',
        ownerId: owner,
      });
      if (entry) await settleSaved(true);
      if (!stillCurrent()) {
        effects.setUploading(false);
        return;
      }
      if (!entry) {
        await failSave();
        return;
      }
      savedEntry.current = entry;
      effects.haptic();
      // The ride reaches the feed, the heatmap and the week from here. The
      // engine reads the track out of the FIT the save just wrote.
      const engineActivityId = await effects.writeProvisionalActivity(entry);
      if (!stillCurrent()) {
        effects.setUploading(false);
        return;
      }
      if (engineActivityId) {
        savedEntry.current = (await effects.attachEngineActivity(entry.id, engineActivityId)) ?? {
          ...entry,
          engineActivityId,
        };
        const followed = effects.followedPlan();
        if (followed) {
          try {
            effects.storeStepLog(
              engineActivityId,
              rebaseSteps(stepSpans(followed), trimmedStreams, timeBase, session.pauseIntervals)
            );
          } catch (error) {
            // The ride is saved whatever becomes of its steps.
            log.warn('Step log not kept', error);
          }
        }
      }
    }

    const engineActivityId = savedEntry.current.engineActivityId;
    const write = planWrite(planAnswer, startedFrom(pairedEventId, lineId));
    if (write && engineActivityId) {
      try {
        effects.assignPlanEntry(engineActivityId, write);
      } catch (error) {
        // An entry removed meanwhile leaves the activity unassigned, and the save stands.
        log.warn('Plan entry not assigned', error);
      }
    }

    if (!stillCurrent()) {
      effects.setUploading(false);
      return;
    }

    if (!uploadable) {
      log.log(
        staysOnDevice
          ? 'Source cannot upload - recording saved to library only'
          : withoutScope
            ? 'Recorded without the upload scope - recording saved to library only'
            : 'Auto-upload off - recording saved to library only'
      );
      finish(
        staysOnDevice
          ? t(garmin ? 'recording.savedLocallyNoUploadGarmin' : 'recording.savedLocallyNoUpload')
          : withoutScope
            ? t('recording.savedLocallyNoScope')
            : t('recording.savedLocally', SAVED_LOCALLY_FALLBACK),
        stillCurrent
      );
      return;
    }

    const result = await effects.uploadNow(savedEntry.current.id);
    if (!stillCurrent()) {
      effects.setUploading(false);
      return;
    }

    switch (result.outcome) {
      case FfiUploadOutcome.Uploaded: {
        effects.invalidateActivities();
        // The feed reads the engine, so the new ride is absent until a sync brings it in.
        try {
          effects.requestSyncRefresh();
        } catch (error) {
          log.warn('Post-upload sync request failed', error);
        }
        // A ride that joined an activity intervals.icu holds was closed without a send. The
        // answer names the row only when the ride went to a joined row, so a ride sent, or one
        // saved under its own key, says nothing.
        const joinedRow =
          !!engineActivityId && engineActivityId !== effects.ownActivityId(savedEntry.current.id);
        finish(
          result.heldUpstream && joinedRow
            ? t('recording.addedFromIntervals', 'Added to the activity from intervals.icu.')
            : null,
          stillCurrent
        );
        return;
      }

      case FfiUploadOutcome.PermissionBlocked:
        // The engine announces the refusal, which is what marks the grant.
        effects.setError(
          t(
            'recording.permissionExplanation',
            'Veloq needs your permission to upload activities to intervals.icu'
          )
        );
        if (effects.isOAuthConfigured()) {
          effects.setShowPermissionFix(true);
        }
        effects.setUploading(false);
        return;

      case FfiUploadOutcome.Rejected:
        effects.setError(
          t(
            'recording.uploadRejected',
            'intervals.icu refused this file. The ride is kept in My recordings.'
          )
        );
        effects.setErrorDetail(result.errorDetail ?? null);
        effects.setKept(savedEntry.current);
        effects.setUploading(false);
        return;

      case FfiUploadOutcome.Missing:
        effects.setError(
          t(
            'recording.uploadMissing',
            "This ride's file is no longer on the device, so it cannot be uploaded."
          )
        );
        effects.setUploading(false);
        return;

      case FfiUploadOutcome.AuthExpired:
      // Saved for an athlete no longer signed in: it waits for them.
      case FfiUploadOutcome.OtherAthlete:
        finish(
          t('recording.savedQueuedAuth', 'Activity saved. It will upload when you sign in again.'),
          stillCurrent
        );
        return;

      case FfiUploadOutcome.Network:
      case FfiUploadOutcome.Retriable:
      // The ride was not pending, or it was and its upload finished
      // before this call could join it, so the queue settles it.
      case FfiUploadOutcome.NotStarted:
        log.log('Upload deferred, recording waits in the library');
        finish(
          t(
            'recording.savedQueued',
            'Activity saved. It will upload automatically when connectivity is restored.'
          ),
          stillCurrent
        );
        return;

      default: {
        const unhandled: never = result.outcome;
        throw new Error(`Unhandled upload outcome: ${unhandled}`);
      }
    }
  } catch (err) {
    log.warn('Save or upload threw', err);
    effects.setError(t(engineErrorKey(err, 'recording.uploadFailed')));
    effects.setCanRetry(true);
    effects.setUploading(false);
  } finally {
    settleIfLeft();
  }
}
