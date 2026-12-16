import { addLocalDays, formatLocalDate } from '@/shared/time/localDay';
import { useQuery } from '@tanstack/react-query';
import type { FfiPlannedEvent } from 'veloqrs';
import { CACHE } from '@/shared/app/constants';
import { useAuthStore } from '@/shared/app/AuthStore';
import { useEngineChannel } from '@/shared/native/useEngineChannel';
import { BODY_STORED_CHANNEL } from '@/shared/native/engineChannels';
import { readPlannedWorkouts } from '@/features/home/lib/calendarEvents';
import { queryKeys } from '@/shared/query/queryKeys';

/**
 * Read the planned workouts ahead from the engine's stored calendar window.
 * The banner draws today and tomorrow from the forward fortnight the sync owns.
 */
const WINDOW_DAYS = 14;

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

  useEngineChannel(BODY_STORED_CHANNEL, queryKey, 'calendar');
  // A source connected or removed changes whether the stored plan is offered.
  useEngineChannel('settings', queryKey);

  const query = useQuery<FfiPlannedEvent[]>({
    queryKey,
    queryFn: () => readPlannedWorkouts(today, horizon),
    enabled: isAuthenticated,
    // SQLite is the source, so a sync decides freshness, not a clock.
    staleTime: Infinity,
    gcTime: CACHE.HOUR, // 1 hour
  });

  const todayWorkout = query.data?.find((e) => e.day === today) ?? null;
  const tomorrowWorkout = query.data?.find((e) => e.day === tomorrow) ?? null;

  return {
    todayWorkout,
    tomorrowWorkout,
    isLoading: query.isLoading,
  };
}
