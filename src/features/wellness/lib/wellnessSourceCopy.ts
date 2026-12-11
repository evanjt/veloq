import { FfiSourceKind, type FfiWellnessSource } from 'veloqrs';
import type { TFunction } from 'i18next';

/**
 * The copy every wellness surface draws from the source that serves the
 * library's wellness, so each names it the same way. An unknown source names
 * none rather than guessing one.
 */

/** Which source serves wellness, as the copy keys on it. */
export type WellnessSourceKind = 'garmin' | 'intervals' | 'appleHealth' | null;

export function wellnessSourceKind(source: FfiWellnessSource | undefined): WellnessSourceKind {
  if (!source?.available) return null;
  if (source.kind === FfiSourceKind.Garmin) return 'garmin';
  if (source.kind === FfiSourceKind.Intervals) return 'intervals';
  if (source.kind === FfiSourceKind.AppleHealth) return 'appleHealth';
  return null;
}

/** The line under a wellness figure that names where it comes from. */
export function wellnessSourceLine(kind: WellnessSourceKind, t: TFunction): string | null {
  if (kind === 'garmin') return t('wellness.sourceGarmin');
  if (kind === 'intervals') return t('wellness.sourceIntervals');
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
