import { FfiSourceKind, type FfiWellnessSource } from 'veloqrs';
import type { TFunction } from 'i18next';
import { SOURCE_NAME_KEY } from '@/shared/format/syncErrorReason';
import type { WellnessData } from '@/features/activity/light';
import { kindOfSource, trendSourceKind, type WellnessSourceKind } from '@/shared/format/sourceKind';

/**
 * The copy every wellness surface draws from the source that serves the
 * library's wellness, so each names it the same way. An unknown source names
 * none rather than guessing one.
 */

export { trendSourceKind, type WellnessSourceKind };

export function wellnessSourceKind(source: FfiWellnessSource | undefined): WellnessSourceKind {
  if (!source?.available) return null;
  return kindOfSource(source.kind);
}

/** The line under a wellness figure that names where it comes from. */
export function wellnessSourceLine(kind: WellnessSourceKind, t: TFunction): string | null {
  if (kind === 'garmin') return t('wellness.sourceGarmin');
  if (kind === 'intervals') return t('wellness.sourceIntervals');
  if (kind === 'healthConnect') return t('wellness.sourceHealthConnect');
  if (kind === 'appleHealth') return t('wellness.sourceAppleHealth');
  return null;
}

/**
 * The HRV label: Garmin's figure is one overnight average a day, and Apple
 * Health's is SDNN, a different measure from intervals.icu's RMSSD. Each says so.
 */
export function hrvLabel(kind: WellnessSourceKind, t: TFunction): string {
  if (kind === 'appleHealth') return t('wellness.hrvSdnn');
  return kind === 'garmin' ? t('wellness.hrvOvernight') : t('metrics.hrv');
}

/** The short HRV label, for a surface with room for a word or two. */
export function hrvShortLabel(kind: WellnessSourceKind, t: TFunction): string {
  if (kind === 'appleHealth') return t('wellness.hrvSdnnShort');
  return kind === 'garmin' ? t('wellness.hrvOvernightShort') : t('metrics.hrv');
}

/**
 * Whether the self-report figures (soreness, fatigue, stress, mood,
 * motivation) belong on screen. A known source that serves none leaves them
 * out; an unknown one hides nothing.
 */
export function showsSelfReport(source: FfiWellnessSource | undefined): boolean {
  return source === undefined || source.selfReport;
}

/** What a day carries of where its HRV came from. */
export interface DayHrvSource {
  hrvSource?: FfiSourceKind | undefined;
  hrvMethod?: string | undefined;
}

/**
 * The kind a day's HRV came from, the library's only when the day names no source. A source
 * with no wellness copy, imported files for one, names none rather than the library's.
 */
function dayHrvKind(day: DayHrvSource, library: WellnessSourceKind): WellnessSourceKind {
  return day.hrvSource === undefined ? library : kindOfSource(day.hrvSource);
}

/**
 * One day's HRV label. The method the day carries decides it: SDNN is its own
 * measure and RMSSD is the plain HRV. A day with no method takes its source's
 * label, so a Garmin day among intervals.icu days still reads as overnight.
 */
export function dayHrvLabel(day: DayHrvSource, library: WellnessSourceKind, t: TFunction): string {
  if (day.hrvMethod === 'sdnn') return t('wellness.hrvSdnn');
  if (day.hrvMethod === 'rmssd') return t('metrics.hrv');
  return hrvLabel(dayHrvKind(day, library), t);
}

/** The line that names where one day's HRV came from. */
export function dayHrvSourceLine(
  day: DayHrvSource,
  library: WellnessSourceKind,
  t: TFunction
): string | null {
  return wellnessSourceLine(dayHrvKind(day, library), t);
}

/**
 * The method one day's HRV was measured by. A day with no method takes its source's:
 * Apple Health is SDNN, Garmin an overnight average, the rest RMSSD.
 */
export function dayHrvMethod(day: DayHrvSource, library: WellnessSourceKind): string {
  if (day.hrvMethod) return day.hrvMethod;
  const kind = dayHrvKind(day, library);
  if (kind === 'appleHealth') return 'sdnn';
  return kind === 'garmin' ? 'overnight' : 'rmssd';
}

/** What a day carries of the figures the readout names a source for. */
export type DaySourcedFigures = Pick<
  WellnessData,
  | 'hrv'
  | 'hrvSource'
  | 'hrvMethod'
  | 'restingHR'
  | 'restingHrSource'
  | 'sleepSecs'
  | 'sleepScore'
  | 'sleepSource'
  | 'weight'
  | 'weightSource'
>;

const KIND_SOURCE: Record<Exclude<WellnessSourceKind, null>, FfiSourceKind> = {
  garmin: FfiSourceKind.Garmin,
  intervals: FfiSourceKind.Intervals,
  healthConnect: FfiSourceKind.HealthConnect,
  appleHealth: FfiSourceKind.AppleHealth,
};

/**
 * The lines naming where one day's figures came from, a line for each source that gave
 * any of them: "HRV, resting HR from intervals.icu", "Sleep, weight from Garmin". A
 * figure that names no source takes the library's. A day whose figures all came from one
 * source with its own wellness copy gets the plain "Wellness from" line, one from imported
 * files or the phone names the figures instead, and a day with no figure gets none.
 */
export function daySourceLines(
  day: DaySourcedFigures,
  library: WellnessSourceKind,
  t: TFunction
): { key: string; text: string }[] {
  const figures: [string, boolean, FfiSourceKind | undefined][] = [
    [t('metrics.hrv') as string, day.hrv != null, day.hrvSource],
    [t('wellness.restingHR') as string, day.restingHR != null, day.restingHrSource],
    [
      t('wellness.sleep') as string,
      day.sleepSecs != null || day.sleepScore != null,
      day.sleepSource,
    ],
    [t('wellness.weight') as string, day.weight != null, day.weightSource],
  ];
  const libraryKind = library === null ? undefined : KIND_SOURCE[library];
  const groups = new Map<FfiSourceKind, string[]>();
  for (const [label, present, source] of figures) {
    if (!present) continue;
    const kind = source ?? libraryKind;
    if (kind === undefined) continue;
    groups.set(kind, [...(groups.get(kind) ?? []), label]);
  }
  const kinds = [...groups.keys()];
  if (kinds.length === 1) {
    const only = kinds[0] as FfiSourceKind;
    const line = wellnessSourceLine(kindOfSource(only), t);
    if (line) return [{ key: String(only), text: line }];
  }
  return kinds.map((kind) => ({
    key: String(kind),
    text: t('wellness.figureFrom', {
      figure: (groups.get(kind) ?? []).join(', '),
      source: t(SOURCE_NAME_KEY[kind]),
    }) as string,
  }));
}
