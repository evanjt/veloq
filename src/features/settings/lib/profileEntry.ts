import type { TFunction } from 'i18next';
import { FfiSourceKind, type FfiProfileFieldEntry } from 'veloqrs';

/** The value in force for a field, null when no source gives one. */
export function profileValue(entry: FfiProfileFieldEntry): string | null {
  return entry.value ?? null;
}

/** The source's name as a caption reads it. */
function sourceName(t: TFunction, kind: FfiSourceKind): string {
  switch (kind) {
    case FfiSourceKind.Intervals:
      return t('thresholds.profileSource.intervals');
    case FfiSourceKind.Garmin:
      return t('thresholds.profileSource.garmin');
    case FfiSourceKind.Files:
      return t('thresholds.profileSource.files');
    case FfiSourceKind.Phone:
      return t('thresholds.profileSource.phone');
    case FfiSourceKind.HealthConnect:
      return t('thresholds.profileSource.healthConnect');
    default:
      return t('thresholds.profileSource.appleHealth');
  }
}

/** Where a field's value came from, empty when no source gives one. */
export function profileSource(t: TFunction, entry: FfiProfileFieldEntry): string {
  return entry.value != null && entry.source != null ? sourceName(t, entry.source) : '';
}

/** Up to two initials of a name, the first letters of its first and last words. */
export function nameInitials(name: string | null | undefined): string {
  const words = (name ?? '').split(/\s+/).filter(Boolean);
  if (words.length === 0) return '';
  const first = Array.from(words[0] ?? '')[0] ?? '';
  const last = words.length > 1 ? (Array.from(words[words.length - 1] ?? '')[0] ?? '') : '';
  return (first + last).toLocaleUpperCase();
}
