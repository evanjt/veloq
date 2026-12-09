import { wallClockSecondsToLocalDate } from '@/shared/time/startDate';

const pad = (n: number) => String(n).padStart(2, '0');

/** A ride whose kept original failed its check while an export was built. */
export interface UnreadableOriginal {
  key: string;
  /** Where the ride came from, as its original was kept. */
  source: string;
  /** The ride's start, in Unix seconds. */
  start: number;
}

/**
 * The rides an export left their original out for, each named by its start and source. The start
 * is a stored wall-clock value, so it is read as that wall clock and not shifted to the device's zone.
 */
export function unreadableOriginalNames(entries: readonly UnreadableOriginal[]): string {
  return entries
    .map((entry) => {
      const local = wallClockSecondsToLocalDate(entry.start);
      const day = `${local.getFullYear()}-${pad(local.getMonth() + 1)}-${pad(local.getDate())}`;
      const time = `${pad(local.getHours())}:${pad(local.getMinutes())}`;
      return `${day} ${time} (${entry.source})`;
    })
    .join(', ');
}
