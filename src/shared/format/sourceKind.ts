import type { FfiSourceKind } from 'veloqrs';

/**
 * The numbers the engine's source kinds take in the generated bindings, by the word the link
 * writes for each. They are matched here, not imported from the enum, so the linked browser,
 * which has no native module, runs the same rule. `nativeContracts.test.ts` holds the table to
 * the bindings.
 */
export const SOURCE_KIND = {
  intervals: 1,
  garmin: 2,
  files: 3,
  phone: 4,
  healthConnect: 5,
  appleHealth: 6,
} as const;

/** Which source serves wellness, as the copy keys on it. */
export type WellnessSourceKind = 'garmin' | 'intervals' | 'healthConnect' | 'appleHealth' | null;

/** The copy kind a stored source stands for, none for a source with no wellness copy. */
export function kindOfSource(source: FfiSourceKind | undefined): WellnessSourceKind {
  if (source === SOURCE_KIND.garmin) return 'garmin';
  if (source === SOURCE_KIND.intervals) return 'intervals';
  if (source === SOURCE_KIND.healthConnect) return 'healthConnect';
  if (source === SOURCE_KIND.appleHealth) return 'appleHealth';
  return null;
}

/**
 * The source a trend names: the one that gave every reading it used. A window
 * from several sources is mixed and names none. A trend that carries no
 * sources falls back to the library's.
 */
export function trendSourceKind(
  sources: readonly FfiSourceKind[] | undefined,
  library: WellnessSourceKind
): WellnessSourceKind {
  if (sources === undefined) return library;
  return sources.length === 1 ? kindOfSource(sources[0]) : null;
}
