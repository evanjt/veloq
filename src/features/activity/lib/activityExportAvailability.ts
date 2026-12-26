/** Whether one file format can be written for an activity, and why not when it cannot. */
type ExportFormatAvailability =
  | { available: true }
  | { available: false; reason: 'export.noTrack' | 'export.noSamples' | 'export.noTimes' };

interface ActivityExportAvailability {
  gpx: ExportFormatAvailability;
  fit: ExportFormatAvailability;
  json: boolean;
  csv: boolean;
}

/**
 * The formats an activity's export sheet offers. GPX is a track, so it needs one. FIT is written
 * from the timed samples, which an indoor session holds without a track, and a track is timed
 * rows too. The engine's `hasSamples` also counts strength sets, which FIT holds with no samples.
 * A track with no stored times has nothing to write a recording from yet, and says so.
 * JSON and CSV are the documents of a strength session, offered only when the engine answers sets
 * for it.
 */
export function activityExportAvailability({
  hasTrack,
  hasSamples,
  hasSets,
  trackWithoutTimes = false,
}: {
  hasTrack: boolean;
  hasSamples: boolean;
  hasSets: boolean;
  /** The track has no stored times and no kept original stands in for the file. */
  trackWithoutTimes?: boolean;
}): ActivityExportAvailability {
  return {
    gpx: hasTrack ? { available: true } : { available: false, reason: 'export.noTrack' },
    fit:
      trackWithoutTimes && !hasSamples
        ? { available: false, reason: 'export.noTimes' }
        : hasTrack || hasSamples
          ? { available: true }
          : { available: false, reason: 'export.noSamples' },
    json: hasSets,
    csv: hasSets,
  };
}
