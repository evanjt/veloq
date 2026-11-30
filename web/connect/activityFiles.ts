// An activity's GPX and FIT as files: whether the phone lists the method that writes each format,
// and the export that asks for it and saves the answer. The activity page's menu and the recording
// page's header both read this, so each activity format is asked the same way wherever it is offered.

import { fitToSave, gpxToSave, type ActivityFitAnswer, type ActivityGpxAnswer } from './activity';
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

/**
 * Asks the phone for the activity in this format and saves the file it answers. An answer with no
 * file, such as a track the export privacy trim removed or an activity with no samples, saves nothing.
 * A GPX is saved as the text the phone wrote; a FIT is saved as the bytes its base64 text holds.
 */
export async function exportActivityFile(
  queries: QueryClient,
  format: ActivityFormat,
  id: string
): Promise<void> {
  if (format === 'gpx') {
    const file = gpxToSave((await queries.fetch(METHODS.gpx, { id })) as ActivityGpxAnswer);
    if (file) saveText(file.filename, MIME.gpx, file.content);
    return;
  }
  const file = fitToSave((await queries.fetch(METHODS.fit, { id })) as ActivityFitAnswer);
  if (file) saveBytes(file.filename, MIME.fit, file.bytes);
}
