import type { TFunction } from 'i18next';
import type { FfiDepartedRide } from 'veloqrs';
import { formatShortDate } from '@/shared/format';
import { wallClockSecondsToLocalDate } from '@/shared/time/startDate';
import { inform } from '@/shared/ui/dialog';

/**
 * The most rides named by name in a list of rides that left a section. The
 * rest are counted, so a long edit cannot grow a notice past the window. The
 * merge sheet's list of left-out rides uses the same cap.
 */
export const MAX_NAMED_RIDES = 5;

/**
 * One line per ride a section edit took out of the section, named by the
 * engine from the library, up to `MAX_NAMED_RIDES` and then a count of the
 * rest. An edit that took none out has no lines.
 */
export function departedRideLines(rides: readonly FfiDepartedRide[], t: TFunction): string[] {
  const named = rides.slice(0, MAX_NAMED_RIDES).map((ride) =>
    t('sections.rideLeft', {
      name: ride.name,
      date: formatShortDate(wallClockSecondsToLocalDate(ride.date)),
    })
  );
  if (rides.length <= MAX_NAMED_RIDES) return named;
  return [...named, t('sections.mergeDroppedMore', { count: rides.length - MAX_NAMED_RIDES })];
}

/** Tell the athlete which rides an edit took out of the section, when it took any. */
export function announceDepartedRides(rides: readonly FfiDepartedRide[], t: TFunction): void {
  const lines = departedRideLines(rides, t);
  if (lines.length === 0) return;
  inform({ title: t('sections.ridesLeftTitle'), message: lines.join('\n') });
}
