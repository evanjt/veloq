/**
 * The names whole-library ride archives were written under by earlier builds.
 * Nothing writes them now; the launch sweep still removes any that remain in
 * the exports cache.
 */

export const BULK_EXPORT_PREFIX = 'veloq-activities-';

/** The extensions those archives were written with. */
export const BULK_EXPORT_EXTENSION = {
  gpx: 'zip',
  geojson: 'geojson',
} as const;
