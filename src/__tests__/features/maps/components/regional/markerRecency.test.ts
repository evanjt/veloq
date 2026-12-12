import { recencyAge, useMapGeoJSON } from '@/features/maps/hooks/useMapGeoJSON';
import { localWallClockToEpochSeconds } from '@/shared/time/startDate';
import { renderHook } from '@testing-library/react-native';

const DAY = 86_400;

const YEAR = 365 * DAY;

function buildArgs(): Parameters<typeof useMapGeoJSON>[0] {
  return {
    allActivities: [],
    activityCenters: {},
    userLocation: null,
    selected: null,
    isDark: false,
  };
}

/**
 * Scenario: each map marker fades with the age of its ride.
 *
 * Expected behaviour: the age is the elapsed time in years between two
 * wall-clock stamps, capped at one. Both sides are wall-clock seconds, so the
 * gap is the athlete's time and no device offset enters it.
 */

describe('recencyAge', () => {
  const now = localWallClockToEpochSeconds(new Date(2026, 10, 9, 10, 0));

  vaultIt('reads a ride stamped now as brand new', () => {
    expect(recencyAge(now, now)).toBe(0);
  });

  vaultIt('reads a ride from half a year back as half a year old', () => {
    expect(recencyAge(now - YEAR / 2, now)).toBeCloseTo(0.5, 12);
  });

  vaultIt('caps a ride older than a year at one', () => {
    expect(recencyAge(now - 3 * YEAR, now)).toBe(1);
  });

  it('reads a ride from the day before as one day old', () => {
    expect(recencyAge(now - DAY, now)).toBeCloseTo(DAY / YEAR, 12);
  });
});

vaultDescribe('regionalMapLines', () => {
  /**
   * Scenario: the map no longer draws one line per visible activity, nor a second
   * point per activity.
   *
   * Expected behaviour: the hook builds one point per activity, the marker, and neither a
   * start-point collection nor a per-activity trace collection beside it.
   */

  describe('the lines the map still paints', () => {
    it('builds no start-point collection beside the markers', async () => {
      const { result } = await renderHook(() => useMapGeoJSON(buildArgs()));

      expect('startPointsGeoJSON' in result.current).toBe(false);
    });

    it('builds no per-activity trace collection at all', async () => {
      const { result } = await renderHook(() => useMapGeoJSON(buildArgs()));

      expect('tracesGeoJSON' in result.current).toBe(false);
    });

    it('builds no route group collections: the engine reads them', async () => {
      const { result } = await renderHook(() => useMapGeoJSON(buildArgs()));

      expect('routesGeoJSON' in result.current).toBe(false);
      expect('routeMarkersGeoJSON' in result.current).toBe(false);
    });
  });
});
