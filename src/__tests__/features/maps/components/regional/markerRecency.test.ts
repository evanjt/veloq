import { recencyAge } from '@/features/maps/hooks/useMapGeoJSON';
import { localWallClockToEpochSeconds } from '@/shared/time/startDate';

const DAY = 86_400;

const YEAR = 365 * DAY;

/**
 * Scenario: each map marker fades with the age of its ride.
 *
 * Expected behaviour: the age is the elapsed time in years between two
 * wall-clock stamps, capped at one. Both sides are wall-clock seconds, so the
 * gap is the athlete's time and no device offset enters it.
 */

describe('recencyAge', () => {
  const now = localWallClockToEpochSeconds(new Date(2026, 10, 9, 10, 0));

  it('reads a ride from the day before as one day old', () => {
    expect(recencyAge(now - DAY, now)).toBeCloseTo(DAY / YEAR, 12);
  });
});
