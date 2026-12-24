import type { TFunction } from 'i18next';
import { recordingFitExists } from '@/features/recording/lib/storage/recordingLibrary';
import { awaitExportPrivacyAnswer, type ShareAnchor } from '@/features/settings/light';
import { buildActivityFitFile, buildRecordingFitFile } from '@/shared/native/gpxFile';
import { shareFileBytes } from '@/shared/native/shareFile';
import { formatLocalDate } from '@/shared/time/localDay';
import { NothingToShareError } from '@/shared/ui/shareFailure';
import type { RecordingLibraryEntry } from '../types';

/**
 * Send a recording's FIT file where the athlete chooses, answering whether the
 * file is still on the device. What goes out is the engine's FIT for the
 * recording's stored activity, written through the export privacy trim, so the
 * file on disk, which keeps the start and end of the track, is never handed
 * out. A recording with no stored activity is read by the path of its file and
 * trimmed the same way. Nothing is built until the athlete has answered the
 * export privacy question, and a dismissal shares nothing while the file stays
 * on the device. It is named by the recording's name and local date.
 * Rejects when the trim leaves too little of the track, when the engine cannot
 * read the file or answer, and when the share itself fails, so the caller can
 * say so.
 */
export async function shareRecordingFit(
  entry: RecordingLibraryEntry,
  t: TFunction,
  anchor?: ShareAnchor
): Promise<boolean> {
  if (entry.kind !== 'fit' || !entry.fitPath) return false;
  if (!(await recordingFitExists(entry))) return false;
  if (!(await awaitExportPrivacyAnswer(t))) return true;
  const file = entry.engineActivityId
    ? buildActivityFitFile(entry.engineActivityId)
    : buildRecordingFitFile(entry.fitPath, entry.name);
  if (!file) throw new NothingToShareError();
  const name = `${entry.name} ${formatLocalDate(new Date(entry.startTime))}`;
  await shareFileBytes({ bytes: file.content, name, kind: 'fit', anchor });
  return true;
}
