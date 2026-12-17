import type { FfiStrengthNameChoice, FfiUploadResult, StrengthImportResult } from 'veloqrs';

import { importStrengthSession } from '@/features/recording/lib/storage/recordingLibrary';
import {
  keptReason,
  savedNoticeKey,
  type SavedNoticeKey,
} from '@/features/recording/lib/strengthFinish';
import { uploadRecordingNow } from '@/features/recording/lib/upload/intervalsUploads';
import { parseDecimalInput } from '@/shared/format/decimalInput';

/** A typed local date and time as Unix seconds, or undefined while it names no real moment. */
export function parseStartInput(date: string, time: string): number | undefined {
  const day = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(date.trim());
  const clock = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!day || !clock) return undefined;
  const [year, month, dayOfMonth] = [Number(day[1]), Number(day[2]), Number(day[3])];
  const [hours, minutes] = [Number(clock[1]), Number(clock[2])];
  if (hours > 23 || minutes > 59) return undefined;
  const at = new Date(year, month - 1, dayOfMonth, hours, minutes);
  // `Date` rolls an impossible day into the next month.
  if (at.getMonth() !== month - 1 || at.getDate() !== dayOfMonth) return undefined;
  return at.getTime() / 1000; // true-instant: the athlete's typed local date and time
}

/** A typed length in minutes as whole seconds, or undefined while it is not a length. */
export function parseLengthSecs(minutes: string): number | undefined {
  const value = parseDecimalInput(minutes);
  return value !== null && value > 0 && value <= 24 * 60 ? Math.round(value * 60) : undefined;
}

type FinishedImportOutcome =
  | Exclude<StrengthImportResult, { kind: 'imported' }>
  /** Stored. `notice` is null when it uploaded and the feed shows it. */
  | { kind: 'imported'; notice: SavedNoticeKey | null };

/**
 * Store a strength file as finished training and send it, unless the recording is kept on the
 * device. A stored session whose upload fails stays queued in the library.
 */
export async function importFinishedSession(input: {
  data: ArrayBuffer;
  fileName: string;
  start: number | undefined;
  lengthSecs: number | undefined;
  choices: FfiStrengthNameChoice[];
}): Promise<FinishedImportOutcome> {
  const kept = keptReason();
  const answer = importStrengthSession({ ...input, keepOnDevice: kept !== null });
  if (answer.kind !== 'imported') return answer;
  let upload: FfiUploadResult | null = null;
  if (!kept) {
    try {
      upload = await uploadRecordingNow(answer.entry.id);
    } catch {
      // empty-on-error: the row is stored and queued, which the notice for no answer says.
    }
  }
  return {
    kind: 'imported',
    notice: savedNoticeKey({ kind: 'saved', entry: answer.entry, kept, upload }),
  };
}
