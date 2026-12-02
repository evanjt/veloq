// An activity's GPX and FIT as files: whether the phone lists the method that writes each format,
// and the export that asks for it and saves the answer. The activity page's menu and the recording
// page's header both read this, so each activity format is asked the same way wherever it is offered.

import { fitToSave, gpxToSave, type ActivityFitAnswer, type ActivityGpxAnswer } from './activity';
import { failedOutcome, type ExportOutcome } from './exportOutcome';
import { saveBytes, saveText } from './download';
import type { QueryClient } from './query';

export type ActivityFormat = 'gpx' | 'fit';

/** The phone's export method for each activity format. */
const METHODS = { gpx: 'export.activityGpx', fit: 'export.activityFit' } as const;

const MIME = { gpx: 'application/gpx+xml', fit: 'application/vnd.ant.fit' } as const;

/** Whether the phone lists the method that writes the activity in this format. */
export function activityFormatListed(
  queries: QueryClient | undefined,
  format: ActivityFormat
): boolean {
  return queries?.lists(METHODS[format]) ?? false;
}

/** The reason an answer that is not ready saves nothing, in the phone's own words. */
function notReady(answer: { outcome: string } | null | undefined): ExportOutcome {
  const outcome = answer?.outcome;
  return outcome === 'noTrack' || outcome === 'noRows' || outcome === 'trimmedAway'
    ? { outcome }
    : { outcome: 'noFile' };
}

/**
 * Asks the phone for the activity in this format and saves the file it answers. An answer with no
 * file, such as a track the export privacy trim removed or an activity with no samples, saves
 * nothing and says why in the outcome; a read that fails is an outcome too, never a throw.
 * A GPX is saved as the text the phone wrote; a FIT is saved as the bytes its base64 text holds.
 */
export async function exportActivityFile(
  queries: QueryClient,
  format: ActivityFormat,
  id: string
): Promise<ExportOutcome> {
  try {
    if (format === 'gpx') {
      const answer = (await queries.fetch(METHODS.gpx, { id })) as ActivityGpxAnswer;
      const file = gpxToSave(answer);
      if (!file) return notReady(answer);
      saveText(file.filename, MIME.gpx, file.content);
      return { outcome: 'saved', filename: file.filename };
    }
    const answer = (await queries.fetch(METHODS.fit, { id })) as ActivityFitAnswer;
    const file = fitToSave(answer);
    if (!file) return notReady(answer);
    saveBytes(file.filename, MIME.fit, file.bytes);
    return { outcome: 'saved', filename: file.filename };
  } catch (error) {
    return failedOutcome(error);
  }
}
