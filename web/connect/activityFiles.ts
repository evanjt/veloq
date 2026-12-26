// An activity's GPX and FIT as files: whether the phone lists the method that writes each format,
// and the export that asks for it and saves the answer. The activity page's menu and the recording
// page's header both read this, so each activity format is asked the same way wherever it is offered.

import type { TFunction } from 'i18next';

import { fitToSave, gpxToSave, type ActivityFitAnswer, type ActivityGpxAnswer } from './activity';
import { failedOutcome, type ExportOutcome } from './exportOutcome';
import { saveBytes, saveText } from './download';
import type { QueryClient } from './query';
import type { FfiSourceKind, FitSource } from './schema';
import { ACCOUNT_SOURCES, SOURCE_NAMES } from './sources';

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

/** Why an activity format is not offered. */
export type ExportReason = 'noTrack' | 'noSamples' | 'noTimes' | 'needsUpdate';

export type ActivityExport = { available: true } | { available: false; reason: ExportReason };

/** The translation key of each reason, which every place that shows one reads. */
export const EXPORT_REASON_KEYS = {
  noTrack: 'connectPage.activity.exportNoTrack',
  noSamples: 'connectPage.activity.exportNoSamples',
  noTimes: 'connectPage.activity.exportNoTimes',
  needsUpdate: 'connectPage.routes.exportNeedsUpdate',
} as const satisfies Record<ExportReason, string>;

/**
 * What each activity format offers: GPX needs a track, FIT needs timed samples, and either needs
 * the phone to list the method that writes it. A method the phone lacks is reported as needing an
 * update ahead of what the activity holds, because the data cannot be asked for either way.
 */
export function activityExports(
  facts: { hasGpsTrack: boolean; hasSamples: boolean; trackWithoutTimes?: boolean },
  listed: Record<ActivityFormat, boolean>
): Record<ActivityFormat, ActivityExport> {
  const pick = (format: ActivityFormat, held: boolean, reason: ExportReason): ActivityExport =>
    !listed[format]
      ? { available: false, reason: 'needsUpdate' }
      : held
        ? { available: true }
        : { available: false, reason };
  return {
    gpx: pick('gpx', facts.hasGpsTrack, 'noTrack'),
    fit: pick('fit', facts.hasSamples, facts.trackWithoutTimes ? 'noTimes' : 'noSamples'),
  };
}

/**
 * The line that says what a FIT file is, by where it comes from. A kept original from an account
 * names that account; one the athlete imported or the phone recorded is the original file, with
 * no account to credit, as is one from a phone too old to say where it came from.
 */
export function fitSourceLine(
  fitSource: FitSource,
  keptFrom: FfiSourceKind | null | undefined,
  t: TFunction
): string {
  if (fitSource === 'rebuilt') return t('export.fitSourceRebuilt');
  return keptFrom && ACCOUNT_SOURCES.has(keptFrom)
    ? t('export.fitSourceKept', { source: t(SOURCE_NAMES[keptFrom]) })
    : t('export.fitSourceOriginal');
}

/** `activityExports` for a phone, reading which methods it lists. */
export function activityExportsOn(
  queries: QueryClient | undefined,
  facts: { hasGpsTrack: boolean; hasSamples: boolean; trackWithoutTimes?: boolean }
): Record<ActivityFormat, ActivityExport> {
  return activityExports(facts, {
    gpx: activityFormatListed(queries, 'gpx'),
    fit: activityFormatListed(queries, 'fit'),
  });
}

/** The reason an answer that is not ready saves nothing, in the phone's own words. */
function notReady(answer: { outcome: string } | null | undefined): ExportOutcome {
  const outcome = answer?.outcome;
  return outcome === 'noTrack' ||
    outcome === 'noRows' ||
    outcome === 'noTimes' ||
    outcome === 'trimmedAway'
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
