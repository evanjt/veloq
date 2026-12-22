import { recordingFitExists } from '@/features/recording/lib/storage/recordingLibrary';
import { type ShareAnchor } from '@/features/settings/light';
import { buildActivityFitFile } from '@/shared/native/gpxFile';
import { shareFileBytes } from '@/shared/native/shareFile';
import { formatLocalDate } from '@/shared/time/localDay';
import { NothingToShareError } from '@/shared/ui/shareFailure';
import type { RecordingLibraryEntry } from '../types';

/**
 * Send a recording's FIT file where the athlete chooses, answering whether the
 * file is still on the device. What goes out is the engine's FIT for the
 * recording's stored activity, written through the export privacy trim, so the
 * file on disk, which keeps the start and end of the track, is never handed
 * out. It is named by the recording's name and local date. Rejects when the
 * engine has no row for the recording, when the trim leaves too little of the
 * track, or when the engine cannot answer, and when the share itself fails, so
 * the caller can say so.
 */
export async function shareRecordingFit(
  entry: RecordingLibraryEntry,
  anchor?: ShareAnchor
): Promise<boolean> {
  if (entry.kind !== 'fit' || !entry.fitPath) return false;
  if (!(await recordingFitExists(entry))) return false;
  if (!entry.engineActivityId) {
    throw new Error(`Recording ${entry.id} has no engine row to trim from`);
  }
  const file = buildActivityFitFile(entry.engineActivityId);
  if (!file) throw new NothingToShareError();
  const name = `${entry.name} ${formatLocalDate(new Date(entry.startTime))}`;
  await shareFileBytes({ bytes: file.content, name, kind: 'fit', anchor });
  return true;
}
