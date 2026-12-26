import { addLocalDays, formatLocalDate } from '@/shared/time/localDay';
import { useQuery } from '@tanstack/react-query';
import { fitness, FfiStartableGroup, type FfiPlannedEvent, type FfiWeekPlanLine } from 'veloqrs';
import { CACHE } from '@/shared/app/constants';
import { useAuthStore } from '@/shared/app/AuthStore';
import { isAnsweredWorkout, readPlannedWorkouts } from '@/features/home/lib/calendarEvents';
import { isAnsweredLine, readTodayPlanLines } from '@/features/home/lib/todayPlanLines';
import { queryKeys } from '@/shared/query/queryKeys';

/**
 * Read the planned workouts ahead from the engine's stored calendar window.
 * The banner draws today and tomorrow from the forward fortnight the sync owns.
 */
const WINDOW_DAYS = 14;

/** The keys of today's entries the engine says are still unanswered. */
function todayOpenKeys(today: string): Set<string> {
  return new Set(
    fitness
      .startableEntries(today)
      .filter((e) => e.group === FfiStartableGroup.Today)
      .map((e) => e.key)
  );
}

export function useTodayWorkout() {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);

  // Calendar arithmetic, not 24 hours. A spring-forward day is 23 hours long,
  // so adding a fixed day skips a date in the hour before midnight.
  const dayFromNow = (offset: number) => {
    const date = addLocalDays(new Date(), offset);
    return formatLocalDate(date);
  };

  const today = formatLocalDate(new Date());
  const tomorrow = dayFromNow(1);
  const horizon = dayFromNow(WINDOW_DAYS);

  const queryKey = queryKeys.calendar.events(today);

  const query = useQuery<FfiPlannedEvent[]>({
    queryKey,
    queryFn: () => {
      // Today's rows come from the engine's one answer of what is still to do, as Record's do.
      const open = todayOpenKeys(today);
      return readPlannedWorkouts(today, horizon).filter((e) => e.day !== today || open.has(e.key));
    },
    enabled: isAuthenticated,
    // SQLite is the source, so a sync decides freshness, not a clock.
    staleTime: Infinity,
    gcTime: CACHE.HOUR, // 1 hour
  });

  // The athlete's own lines for today are the engine's stored list, read beside the source's.
  const linesKey = queryKeys.calendar.todayPlanLines(today);
  const lines = useQuery<FfiWeekPlanLine[]>({
    queryKey: linesKey,
    queryFn: () => {
      const open = todayOpenKeys(today);
      return readTodayPlanLines(today).filter((line) => open.has(line.id));
    },
    staleTime: Infinity,
    gcTime: CACHE.HOUR,
  });

  // A workout an activity has answered is done, so the banner moves past it to the next one.
  const open = (query.data ?? []).filter((e) => !isAnsweredWorkout(e));
  const todayWorkout = open.find((e) => e.day === today) ?? null;
  const tomorrowWorkout = open.find((e) => e.day === tomorrow) ?? null;

  return {
    todayWorkout,
    tomorrowWorkout,
    todayLines: (lines.data ?? []).filter((line) => !isAnsweredLine(line)),
    isLoading: query.isLoading,
    // A read that failed shows no banner, so the caller can tell it from a day with nothing planned.
    isError: query.isError || lines.isError,
  };
}
