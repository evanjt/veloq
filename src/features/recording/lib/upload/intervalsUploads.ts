/**
 * The intervals.icu write surface.
 *
 * Rust owns the transport, the rate governor, retry, the 401 classification,
 * the multipart body and the whole upload of a recording, which it runs on its
 * own schedule and on the athlete's word alike, the effort and the read-back
 * that follow it included. What is left here is the seam above it: a library
 * that cannot write back, which has no upstream account and starts nothing.
 */

import { FfiUploadOutcome, recordings, type FfiUploadResult } from 'veloqrs';

import { canWriteBack } from '@/shared/app/source/writeBack';
import { DOCUMENTS_ROOT } from '@/features/recording/lib/storage/recordingFiles';

/**
 * Upload one recording now, for the review save and Upload now, and answer how
 * it ended. The engine runs the same sequence its schedule runs for a due ride,
 * with a parked ride requeued first because the athlete asked for it.
 *
 * A library that cannot write back has no account to send to, so nothing starts and
 * the ride keeps its status: marking it uploaded would claim a copy that exists
 * nowhere but this device.
 *
 * Only the athlete's own word (`byAthlete`) skips the wait a lift a watch followed has for the
 * watch's copy, so the review save passes false and queues the upload.
 */
export async function uploadRecordingNow(id: string, byAthlete = true): Promise<FfiUploadResult> {
  if (!canWriteBack()) return { outcome: FfiUploadOutcome.NotStarted, heldUpstream: false };
  return recordings.uploadRecording(id, byAthlete, DOCUMENTS_ROOT);
}
