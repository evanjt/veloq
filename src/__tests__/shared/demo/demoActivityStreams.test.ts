import { getActivityMap, getActivityStreams } from '@/shared/demo/activity';
import { storableTimeStreams } from '@/shared/demo/activity/streams';
import { getActivities } from '@/shared/demo/activity/activities';

function tracked() {
  return getActivities()
    .map((activity) => ({ id: activity.id, map: getActivityMap(activity.id, false) }))
    .filter((entry) => (entry.map?.latlngs?.length ?? 0) >= 4);
}

describe('demoActivityStreams', () => {
  /**
   * Scenario: demo mode stores a GPS track from the route geometry and a time
   * stream sized from the activity's moving time, so the two are never the same
   * length. The engine refuses to compute a lap time when they disagree, so every
   * `section_activities.lap_time` stays NULL, `activity_indicators` stays empty
   * and the feed card draws no section chip.
   *
   * Expected behaviour: a demo activity's time stream carries one value per
   * coordinate of the track that is stored for it.
   */

  describe('demo time streams', () => {
    it('carries one time value per track coordinate', () => {
      const mismatched = tracked()
        .map(({ id, map }) => ({
          id,
          coords: map!.latlngs!.length,
          times: getActivityStreams(id)?.time?.length ?? 0,
        }))
        .filter((entry) => entry.times > 0 && entry.times !== entry.coords);

      expect(mismatched).toEqual([]);
    });
  });

  describe('storableTimeStreams', () => {
    const times = (n: number) => Array.from({ length: n }, (_, i) => i);

    it("stores a stream that is the stored track's length", () => {
      expect(storableTimeStreams(['a'], () => times(3), new Map([['a', 3]]))).toEqual([
        { activityId: 'a', times: times(3) },
      ]);
    });

    it('drops a stream the engine would refuse to read', () => {
      expect(storableTimeStreams(['a'], () => times(4), new Map([['a', 3]]))).toEqual([]);
    });

    it('drops an activity whose track was never stored', () => {
      expect(storableTimeStreams(['a'], () => times(3), new Map())).toEqual([]);
    });

    it('drops an empty stream', () => {
      expect(storableTimeStreams(['a'], () => [], new Map([['a', 0]]))).toEqual([]);
    });
  });
});

describe('demo fitness figures', () => {
  /**
   * Scenario: the demo generator folded its own linear averages into every ride and
   * wellness day, so the demo's fitness matched neither the engine's fold nor its rides.
   *
   * Expected behaviour: the demo writes ride loads only; fitness, fatigue and ramp rate
   * are left to the engine's fold of those loads.
   */
  it('writes no fitness, fatigue or ramp rate on a wellness day', () => {
    const { getWellness } =
      require('@/shared/demo/activity') as typeof import('@/shared/demo/activity');
    const days = getWellness() as unknown as Record<string, unknown>[];
    expect(days.length).toBeGreaterThan(0);
    const withFigures = days.filter(
      (d) => d.ctl !== undefined || d.atl !== undefined || d.rampRate !== undefined
    );
    expect(withFigures).toEqual([]);
  });

  it('keeps a load on every ride and no folded fitness or fatigue', () => {
    const all = getActivities() as unknown as {
      icu_training_load?: number;
      icu_ctl?: number;
      icu_atl?: number;
    }[];
    expect(all.filter((a) => a.icu_training_load != null).length).toBeGreaterThan(50);
    expect(all.filter((a) => a.icu_ctl !== undefined || a.icu_atl !== undefined)).toEqual([]);
  });
});
