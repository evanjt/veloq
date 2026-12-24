import {
  FfiUploadOutcome,
  FfiWeekPlanCommand,
  fitness,
  recordings,
  type FfiUploadResult,
} from 'veloqrs';

import { libraryOriginNow } from '@/shared/app/source/useLibraryOrigin';
import { writeProvisionalActivity } from '@/features/recording/lib/storage/provisionalActivity';
import { finishStrengthRecording } from '@/features/recording/lib/storage/recordingLibrary';
import { endStrengthSurfaces } from '@/features/recording/lib/strengthSurfaces';
import { uploadRecordingNow } from '@/features/recording/lib/upload/intervalsUploads';
import { useUploadPermissionStore } from '@/features/recording/stores/UploadPermissionStore';
import { debug } from '@/shared/debug/debug';
import type { RecordingLibraryEntry } from '../types';

const log = debug.create('Upload');

/** Why a finished session stays on the device instead of going to intervals.icu. */
export type KeptReason = NonNullable<ReturnType<typeof recordings.recordingDestination>>;

type StrengthFinishOutcome =
  /** No set was done: nothing was written and the live session is as it was. */
  | { kind: 'noSets' }
  | {
      kind: 'saved';
      entry: RecordingLibraryEntry;
      /** Set when the row was kept on the device, and then no upload was tried. */
      kept: KeptReason | null;
      /** The upload's answer, null when none was tried. */
      upload: FfiUploadResult | null;
    };

/**
 * Why this recording stays on the device, or null when it goes to intervals.icu. The engine
 * decides from the credential and the stored settings. The one-ride choice to continue without
 * the write scope lives for the session only, so it is applied on top: it keeps a ride the engine
 * would upload, though never a source that cannot upload at all.
 */
export function keptReason(): KeptReason | null {
  const engine = recordings.recordingDestination();
  if (engine === 'sourceCannotUpload') return engine;
  if (useUploadPermissionStore.getState().recordingWithoutScope) return 'noUploadScope';
  return engine;
}

/**
 * Finish the live strength session through the engine and send what it wrote.
 * The file uploaded is the FIT the engine wrote from the done sets, in the
 * athlete's own weight unit, and the engine relinks the session to the
 * activity once the upload lands. A session with no done set is not finished,
 * so the caller can fall back to the manual form. `saveAsWorkout` keeps a copy
 * of the session as a saved workout called `name`, and is off unless asked for. `lineId` is the
 * week plan line the session was started from: the written activity is joined to it, and a line
 * removed meanwhile leaves the activity unjoined and the save standing.
 */
export async function finishStrengthSession(input: {
  name: string;
  /** The athlete changed the name field, rather than leaving the suggestion. */
  nameTyped?: boolean;
  rpe: number | null;
  ownerId: string;
  saveAsWorkout?: boolean;
  lineId?: string | null | undefined;
}): Promise<StrengthFinishOutcome> {
  const kept = keptReason();
  const entry = finishStrengthRecording({
    name: input.name,
    rpe: input.rpe ?? undefined,
    ownerId: input.ownerId,
    keepOnDevice: kept !== null,
    saveAsWorkout: input.saveAsWorkout ?? false,
  });
  if (!entry) return { kind: 'noSets' };
  endStrengthSurfaces();
  // The feed, the week and the heatmap read the engine's row, which the finish does not write.
  const engineActivityId = await writeProvisionalActivity({ ...entry, nameTyped: input.nameTyped ?? false });
  if (input.lineId && engineActivityId) {
    try {
      fitness.changeWeekPlan(
        FfiWeekPlanCommand.Record.new({ id: input.lineId, activityId: engineActivityId })
      );
    } catch (error) {
      log.warn('Week plan line not joined', error);
    }
  }
  if (kept) return { kind: 'saved', entry, kept, upload: null };
  return { kind: 'saved', entry, kept: null, upload: await uploadRecordingNow(entry.id) };
}

/** The translation keys a saved session's notice takes. */
export type SavedNoticeKey =
  | 'recording.savedLocally'
  | 'recording.savedLocallyNoScope'
  | 'recording.savedLocallyNoUpload'
  | 'recording.savedLocallyNoUploadGarmin'
  | 'recording.savedQueued'
  | 'recording.savedQueuedAuth'
  | 'recording.uploadRejected'
  | 'recording.uploadMissing';

/**
 * What to tell the athlete about a session that is saved, as a translation key, or null when it
 * uploaded and the feed shows it. Every other answer leaves the row in the library, which is
 * where it is retried or sent from.
 */
export function savedNoticeKey(
  outcome: Extract<StrengthFinishOutcome, { kind: 'saved' }>
): SavedNoticeKey | null {
  if (outcome.kept === 'sourceCannotUpload') {
    return libraryOriginNow().garmin
      ? 'recording.savedLocallyNoUploadGarmin'
      : 'recording.savedLocallyNoUpload';
  }
  if (outcome.kept === 'noUploadScope') return 'recording.savedLocallyNoScope';
  if (outcome.kept === 'autoUploadOff') return 'recording.savedLocally';
  switch (outcome.upload?.outcome) {
    case FfiUploadOutcome.Uploaded:
      return null;
    case FfiUploadOutcome.PermissionBlocked:
      return 'recording.savedLocallyNoScope';
    case FfiUploadOutcome.Rejected:
      return 'recording.uploadRejected';
    case FfiUploadOutcome.Missing:
      return 'recording.uploadMissing';
    case FfiUploadOutcome.AuthExpired:
    case FfiUploadOutcome.OtherAthlete:
      return 'recording.savedQueuedAuth';
    default:
      return 'recording.savedQueued';
  }
}
