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
   * Scenario: the demo stands in for a library intervals.icu serves, so its wellness days
   * carry the fitness, fatigue and ramp rate a source states. They were left blank on the
   * belief that the engine folds them, and the Fitness tab drew a flat line at zero.
   *
   * Expected behaviour: every demo day carries a finite, positive fitness and fatigue, and
   * fitness falls across a rest phase and rises across a build phase.
   */
  vaultIt('gives every wellness day a fitness and fatigue that follow the plan', () => {
    const { getWellness } =
      require('@/shared/demo/activity') as typeof import('@/shared/demo/activity');
    const { getTrainingDay } =
      require('@/shared/demo/fitness/periodization') as typeof import('@/shared/demo/fitness/periodization');
    const days = getWellness();
    expect(days.length).toBeGreaterThan(0);
    for (const d of days) {
      expect(Number.isFinite(d.ctl)).toBe(true);
      expect(Number.isFinite(d.atl)).toBe(true);
      expect(d.ctl).toBeGreaterThan(0);
      expect(d.atl).toBeGreaterThan(0);
      expect(Number.isFinite(d.rampRate)).toBe(true);
    }
    const last = days.length - 1;
    const across = (phase: string) => {
      const idx = days
        .map((_, i) => i)
        .filter((i) => getTrainingDay(last - i, days[i].id).phase === phase);
      expect(idx.length).toBeGreaterThan(7);
      return days[idx[idx.length - 1]].ctl! - days[idx[0]].ctl!;
    };
    expect(across('illness')).toBeLessThan(0);
    expect(across('build2')).toBeGreaterThan(0);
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
