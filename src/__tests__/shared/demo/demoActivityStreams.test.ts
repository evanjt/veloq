import {
  getActivityMap,
  getActivityStreams,
  getActivities as getActivitiesDemoActivityPowerFieldName,
  getActivityIntervals,
} from '@/shared/demo/activity';
import { storableTimeStreams } from '@/shared/demo/activity/streams';
import { getActivities } from '@/shared/demo/activity/activities';
import { demoRoutes } from '@/shared/demo/routes/routes';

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
    vaultIt('covers a useful number of demo activities', () => {
      expect(tracked().length).toBeGreaterThan(50);
    });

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

    vaultIt('keeps the time stream monotonic and spanning the activity', () => {
      const [{ id }] = tracked();
      const times = getActivityStreams(id)!.time;

      expect(times[0]).toBe(0);
      for (let i = 1; i < times.length; i++) {
        expect(times[i]).toBeGreaterThan(times[i - 1]);
      }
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

vaultDescribe('demoActivityPowerFieldName', () => {
  /**
   * Scenario: demo mode seeds the same body table a live sync writes, so a demo
   * activity carrying a field the Activity schema lacks gives a reader a value
   * no live sync ever supplies. Normalised power is `icu_weighted_avg_watts` on
   * an activity and `weighted_average_watts` only on an interval.
   *
   * Expected behaviour: demo rides carry the Activity schema's name, and their
   * intervals still take normalised power from it.
   */

  describe('demo activity normalised power', () => {
    const rides = () =>
      getActivitiesDemoActivityPowerFieldName().filter((activity) => activity.type === 'Ride');

    it('uses the Activity schema field and never the interval one', () => {
      expect(rides().length).toBeGreaterThan(0);
      for (const ride of rides()) {
        expect(ride).not.toHaveProperty('weighted_average_watts');
        expect(ride).toHaveProperty('icu_weighted_avg_watts');
      }
    });

    it('derives interval normalised power from the activity field', () => {
      const ride = rides().find((activity) => (activity.icu_weighted_avg_watts ?? 0) > 0);
      expect(ride).toBeDefined();
      const { icu_intervals } = getActivityIntervals(ride!.id);
      expect(icu_intervals.some((interval) => (interval.weighted_average_watts ?? 0) > 0)).toBe(
        true
      );
    });
  });
});

vaultDescribe('stable demo activities state figures their data supports', () => {
  /**
   * Scenario: a stable demo ride draws a track shorter than the distance it
   * states, and its heart rate stream peaks well under its stated average with
   * a run of samples held at the clamp.
   *
   * Expected behaviour: the stream mean matches the stated average, almost no
   * sample sits at the clamp, an interval's average heart rate lies within the
   * stream's samples over its span, and a stated distance is within 5 % of the
   * route it draws.
   */
  const stable = () => getActivities().filter((a) => a.id.startsWith('demo-test-'));
  const withHr = () =>
    stable().filter((a) => a.average_heartrate && a.stream_types?.includes('heartrate'));

  it('gives a heart rate stream whose mean is within 3 bpm of the stated average', () => {
    const off = withHr()
      .map((a) => {
        const hr = getActivityStreams(a.id)!.heartrate!;
        const mean = hr.reduce((s, v) => s + v, 0) / hr.length;
        return { id: a.id, mean: Math.round(mean), stated: a.average_heartrate };
      })
      .filter((e) => Math.abs(e.mean - e.stated!) > 3);
    expect(off).toEqual([]);
  });

  it('leaves at most 2 % of heart rate samples at the clamp', () => {
    const clamped = withHr()
      .map((a) => {
        const hr = getActivityStreams(a.id)!.heartrate!;
        return { id: a.id, share: hr.filter((v) => v <= 80).length / hr.length };
      })
      .filter((e) => e.share > 0.02);
    expect(clamped).toEqual([]);
  });

  it('gives each interval an average heart rate within the stream over its span', () => {
    const off: string[] = [];
    for (const a of withHr()) {
      const streams = getActivityStreams(a.id)!;
      for (const interval of getActivityIntervals(a.id).icu_intervals) {
        const span = streams.heartrate!.slice(interval.start_index, interval.end_index + 1);
        if (span.length === 0 || interval.average_heartrate === undefined) continue;
        if (
          interval.average_heartrate < Math.min(...span) ||
          interval.average_heartrate > Math.max(...span)
        ) {
          off.push(`${a.id}#${interval.id}`);
        }
      }
    }
    expect(off).toEqual([]);
  });

  it('states zone times that add up to the moving time for an activity with heart rate', () => {
    const off = withHr()
      .map((a) => {
        const total = (a.icu_hr_zone_times ?? []).reduce((sum, v) => sum + v, 0);
        return { id: a.id, total, moving: a.moving_time };
      })
      .filter((e) => Math.abs(e.total - e.moving) > e.moving * 0.01);
    expect(off).toEqual([]);
  });

  it('states a distance within 5 % of the route it draws', () => {
    const off = stable()
      .map((a) => ({
        a,
        route: demoRoutes.find((r) => r.id === (a as { _routeId?: string })._routeId),
      }))
      .filter(({ route }) => route)
      .map(({ a, route }) => ({ id: a.id, stated: a.distance, route: route!.distance }))
      .filter((e) => Math.abs(e.stated - e.route) / e.route > 0.05);
    expect(off).toEqual([]);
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
