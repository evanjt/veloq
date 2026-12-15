import type { TFunction } from 'i18next';
import { FfiProfileField, FfiSourceKind, type FfiProfileFieldEntry } from 'veloqrs';

const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** What a profile field holds once the athlete leaves its editor. */
type ProfileEntry =
  { kind: 'unchanged' } | { kind: 'clear' } | { kind: 'set'; value: string } | { kind: 'invalid' };

/** The value in force for a field: the athlete's own, else the sourced one. */
export function profileValue(entry: FfiProfileFieldEntry): string | null {
  return entry.athleteValue ?? entry.sourcedValue ?? null;
}

/** Whether `text` is a calendar day, as `YYYY-MM-DD`, no later than `today`. */
function isPastDay(text: string, today: string): boolean {
  const match = DAY_PATTERN.exec(text);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  const real =
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return real && text <= today;
}

/**
 * What a field's text means. Blank clears the athlete's own value and is
 * unchanged when there is none; a sex is `M` or `F`; a birth date is a real day
 * no later than `today`. The engine checks the same rules, so a refusal here
 * writes nothing at all.
 */
export function readProfileEntry(
  entry: FfiProfileFieldEntry,
  text: string,
  today: string
): ProfileEntry {
  const trimmed = text.trim();
  if (trimmed === '') return { kind: entry.athleteValue == null ? 'unchanged' : 'clear' };
  let value = trimmed;
  if (entry.field === FfiProfileField.Sex) {
    value = trimmed.toUpperCase();
    if (value !== 'M' && value !== 'F') return { kind: 'invalid' };
  } else if (entry.field === FfiProfileField.BirthDate && !isPastDay(trimmed, today)) {
    return { kind: 'invalid' };
  }
  return value === entry.athleteValue ? { kind: 'unchanged' } : { kind: 'set', value };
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

/** Where a field's value came from: you, a named source, or not set. */
export function profileSource(t: TFunction, entry: FfiProfileFieldEntry): string {
  if (entry.athleteValue != null) return t('thresholds.source.athlete');
  if (entry.sourcedValue != null && entry.sourcedFrom != null) {
    return sourceName(t, entry.sourcedFrom);
  }
  return t('thresholds.notSet');
}

/**
 * The fitness and fatigue days as typed, two whole numbers above zero
 * separated by a comma or a space, or null when the text is not that.
 */
export function readDaysEntry(text: string): { fitness: number; fatigue: number } | null {
  const parts = text.trim().split(/[\s,/]+/);
  if (parts.length !== 2) return null;
  const [fitness = NaN, fatigue = NaN] = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : NaN));
  if (!Number.isInteger(fitness) || !Number.isInteger(fatigue)) return null;
  if (fitness < 1 || fatigue < 1) return null;
  return { fitness, fatigue };
}

/** Up to two initials of a name, the first letters of its first and last words. */
export function nameInitials(name: string | null | undefined): string {
  const words = (name ?? '').split(/\s+/).filter(Boolean);
  if (words.length === 0) return '';
  const first = Array.from(words[0] ?? '')[0] ?? '';
  const last = words.length > 1 ? (Array.from(words[words.length - 1] ?? '')[0] ?? '') : '';
  return (first + last).toLocaleUpperCase();
}
