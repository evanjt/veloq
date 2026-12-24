import { DEFAULT_ACTIVITY_DAYS } from '@/shared/native/activityWindow.generated';
import { addLocalDays, formatLocalDate } from '@/shared/time/localDay';

interface LaunchWindowStats {
  newestDate?: number | bigint;
  activityWindowOldest: string;
}

/**
 * The oldest day of the default window measured back from `today`, as `YYYY-MM-DD`. The
 * engine holds this window until the athlete widens it, so it is the window's start when the
 * engine cannot be asked.
 */
export function defaultWindowOldest(today: Date): string {
  return formatLocalDate(addLocalDays(today, -DEFAULT_ACTIVITY_DAYS));
}

/**
 * Opens the sync range at the window the athlete asked the device to hold. The oldest stored
 * activity is not that: a ride kept only because a section or record names it can be years
 * older, and a range opened at its date downloads the whole span in between. The newest end
 * is always today and no stored day moves it: the last stored day can lag by weeks after a
 * break, and a track pass bounded by it skips every activity since.
 */
export function seedSyncRange(
  stats: LaunchWindowStats | undefined,
  initialiseRange: (oldest: string) => void
): boolean {
  if (!stats?.newestDate || !stats.activityWindowOldest) return false;
  initialiseRange(stats.activityWindowOldest);
  return true;
}

/**
 * The oldest day the held window reaches back to, as the engine reports it in its stats.
 * A read that fails, or answers without a window, gives the default window's start instead,
 * so a caller naming the reload always has a date.
 */
export function readHeldWindowOldest(
  readStats: () => Pick<LaunchWindowStats, 'activityWindowOldest'> | null | undefined,
  today: Date = new Date()
): string {
  try {
    const oldest = readStats()?.activityWindowOldest;
    if (oldest) return oldest;
  } catch (error) {
    console.warn('[SyncDateRange] Could not read the held window:', error);
  }
  return defaultWindowOldest(today);
}
