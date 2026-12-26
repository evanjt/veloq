import { shiftWeek } from '@/features/fitness';
import { parseDay } from '@/shared/time/localDay';

/** The weeks one read answers, and the step a scroll to the top loads. */
export const WEEKS_RUN = 26;
/** The weeks ahead of this one the list always reaches. */
const WEEKS_AHEAD = 12;

/** The weeks from `first` to `last`, both Mondays, inclusive. 0 when `last` is before `first`. */
export function weeksBetween(first: string, last: string): number {
  const a = parseDay(first);
  const b = parseDay(last);
  if (!a || !b) return 0;
  const days = Math.round(
    (Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / 86_400_000
  );
  return Math.max(0, Math.floor(days / 7) + 1);
}

/** The Monday the list ends on: twelve weeks ahead, or the last planned week when later. */
export function lastWeekShown(thisMonday: string, lastPlanned: string | null | undefined): string {
  const ahead = shiftWeek(thisMonday, WEEKS_AHEAD - 1);
  return lastPlanned && lastPlanned > ahead ? lastPlanned : ahead;
}

/** The Monday a run of `WEEKS_RUN` weeks ending just before `monday` starts on, not before `floor`. */
export function earlierRunStart(monday: string, floor: string | null | undefined): string {
  const start = shiftWeek(monday, -WEEKS_RUN);
  return floor && start < floor ? floor : start;
}

/** The starts of the reads that cover `first` to `last`, a run each. */
export function runStarts(first: string, last: string): string[] {
  const total = weeksBetween(first, last);
  return Array.from({ length: Math.ceil(total / WEEKS_RUN) }, (_, i) =>
    shiftWeek(first, i * WEEKS_RUN)
  );
}

/** The width of a bar part, 0 to 1, against the longest week held. Never past the bar. */
export function barShare(seconds: number, longest: number): number {
  if (!(longest > 0) || !(seconds > 0)) return 0;
  return Math.min(1, seconds / longest);
}

/** The month a row stands under: the month of its Thursday, which is the week's own. */
export function monthOfWeek(monday: string): string {
  return thursdayMonth(monday);
}

function thursdayMonth(monday: string): string {
  const parts = parseDay(monday);
  if (!parts) return '';
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + 3));
  return date.toISOString().slice(0, 7);
}
