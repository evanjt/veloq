import { FfiUploadOutcome, recordings, strength, type FfiUploadResult } from 'veloqrs';

import { libraryOriginNow } from '@/shared/app/source/useLibraryOrigin';
import { saveReviewedLift } from '@/features/recording/lib/storage/recordingLibrary';
import { endStrengthSurfaces } from '@/features/recording/lib/strengthSurfaces';
import { uploadRecordingNow } from '@/features/recording/lib/upload/intervalsUploads';
import { useUploadPermissionStore } from '@/features/recording/stores/UploadPermissionStore';
import type { RecordingLibraryEntry } from '../types';

/** Why a finished session stays on the device instead of going to intervals.icu. */
export type KeptReason = NonNullable<ReturnType<typeof recordings.recordingDestination>>;

type StrengthFinishOutcome =
  /** No set was done: nothing was written and the live session is as it was. */
  | { kind: 'noSets' }
  /** A start already saved the lift under review, and another lift is live. Nothing was done. */
  | { kind: 'settled' }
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
 * Save the lift under review through the engine, in the same save a lift that saves itself
 * takes, and send what it wrote. The engine writes the FIT of the done sets in the athlete's own
 * weight unit, the recording row to the account the lift was started under, the activity row and
 * the plan line the lift came from, and relinks the session once the upload lands. A lift with no
 * done set is not saved, so the caller can fall back to the manual form.
 */
export async function finishStrengthSession(input: {
  name: string;
  /** The athlete changed the name field, rather than leaving the suggestion. */
  nameTyped?: boolean;
  /** The lift under review, which a start or its own time may have saved already. */
  sessionId: string;
}): Promise<StrengthFinishOutcome> {
  if (strength.getLiveStrengthSession()?.id !== input.sessionId) {
    return { kind: 'settled' };
  }
  const kept = keptReason();
  const entry = saveReviewedLift({
    sessionId: input.sessionId,
    name: input.name,
    nameTyped: input.nameTyped ?? false,
    keepOnDevice: kept !== null,
  });
  if (!entry) return { kind: 'noSets' };
  endStrengthSurfaces();
  if (kept) return { kind: 'saved', entry, kept, upload: null };
  return { kind: 'saved', entry, kept: null, upload: await uploadRecordingNow(entry.id, false) };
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
