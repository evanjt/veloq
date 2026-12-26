// What a single-file export ended with, shared by the activity and course exports so every page
// reports a press the same way: the file saved, the reason nothing was, or the read that failed.

export type ExportOutcome =
  | { outcome: 'saved'; filename: string }
  | { outcome: 'noTrack' | 'noRows' | 'noTimes' | 'trimmedAway' | 'noFile' }
  | { outcome: 'failed'; error: string };

/** A rejected read as an outcome, so an export never throws into the page that pressed it. */
export function failedOutcome(error: unknown): ExportOutcome {
  return { outcome: 'failed', error: error instanceof Error ? error.message : String(error) };
}
