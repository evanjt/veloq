import {
  sortByDateId,
  isPaceSport,
  readsAsPace,
  isCyclingActivity,
  isSwimmingActivity,
  measuresPower,
  countsCadenceInSteps,
} from '@/shared/activity/activityUtils';
import {
  fixtures,
  getActivityIntervals,
  getActivityStreams,
  getActivityMap,
  type ApiActivity,
} from '@/shared/demo/activity';
import { DEMO_REFERENCE_DATE } from '@/shared/demo/random';
import { ACTIVITY_TYPES, SPORT_FAMILIES } from '@/shared/native/sportTaxonomy.generated';
import type { ActivityType } from '@/types';

const demoActivities = fixtures.activities;

describe('demoData', () => {
  /**
   * Integration tests using actual demo data.
   * Verifies the full data pipeline works with realistic fixtures,
   * and that fixtures themselves remain shape-valid, unique, and deterministic.
   */

  describe('Demo data integrity', () => {
    vaultIt('keeps ride power in the generated interval rows', () => {
      const intervals = getActivityIntervals('demo-test-0').icu_intervals;
      expect(intervals.length).toBeGreaterThan(0);
      expect(intervals[0].average_watts).toBeGreaterThan(0);
    });

    it('wellness TSB pipeline produces finite form values that track CTL - ATL', () => {
      const sorted = sortByDateId(fixtures.wellness);
      const withTSB = sorted.map((day) => ({
        ...day,
        tsb: Math.round(day.ctl ?? 0) - Math.round(day.atl ?? 0),
      }));

      expect(withTSB.length).toBeGreaterThan(0);
      expect(sorted[sorted.length - 1].id).toBe(DEMO_REFERENCE_DATE);

      withTSB.forEach((day, i) => {
        expect(Number.isFinite(day.tsb)).toBe(true);
        expect(day.tsb).toBeGreaterThanOrEqual(-150);
        expect(day.tsb).toBeLessThanOrEqual(150);

        const ctl = day.ctl ?? 0;
        const atl = day.atl ?? 0;
        expect(Math.abs(day.tsb - (ctl - atl))).toBeLessThanOrEqual(1);

        if (i > 0) {
          expect(withTSB[i].id >= withTSB[i - 1].id).toBe(true);
        }
      });
    });

    vaultIt(
      'activity fixtures have valid types, unique IDs, and the expected stress-test count',
      () => {
        const validTypes = new Set([
          'Ride',
          'Run',
          'Swim',
          'Walk',
          'Hike',
          'VirtualRide',
          'VirtualRun',
          'Workout',
          'WeightTraining',
          'Yoga',
          'Other',
        ]);

        demoActivities.forEach((a: ApiActivity) => {
          expect(validTypes.has(a.type)).toBe(true);
        });

        const ids = demoActivities.map((a) => a.id);
        expect(new Set(ids).size).toBe(ids.length);

        const stress = demoActivities.filter((a) => a.id.startsWith('demo-stress-'));
        expect(stress.length).toBe(20);

        const dateBased = demoActivities.filter(
          (a) =>
            !a.id.startsWith('demo-test-') &&
            !a.id.startsWith('demo-stress-') &&
            !a.id.startsWith('demo-strength-')
        );
        dateBased.forEach((a) => {
          expect(a.id).toMatch(/^demo-\d{4}-\d{2}-\d{2}-\d+$/);
        });
      }
    );

    it('streams are deterministic, monotonic, and have realistic HR ranges', () => {
      const samples = demoActivities.filter((a) => a.distance && a.distance > 0).slice(0, 3);
      expect(samples.length).toBeGreaterThan(0);

      samples.forEach((activity) => {
        const first = getActivityStreams(activity.id);
        const second = getActivityStreams(activity.id);
        expect(first).not.toBeNull();
        if (!first || !second) return;

        expect(second.time).toEqual(first.time);
        expect(second.heartrate).toEqual(first.heartrate);
        expect(second.distance).toEqual(first.distance);

        if (first.time && first.time.length > 1) {
          for (let i = 1; i < first.time.length; i++) {
            expect(first.time[i]).toBeGreaterThan(first.time[i - 1]);
          }
        }

        if (first.distance && first.distance.length > 1) {
          for (let i = 1; i < first.distance.length; i++) {
            expect(first.distance[i]).toBeGreaterThanOrEqual(first.distance[i - 1] * 0.95);
          }
        }

        first.heartrate?.forEach((hr) => {
          expect(hr).toBeGreaterThanOrEqual(60);
          expect(hr).toBeLessThanOrEqual(200);
        });
      });
    });
  });

  describe('Demo data realism (periodization model)', () => {
    vaultIt('FTP varies across activities - not all 250W', () => {
      const ftpValues = new Set(demoActivities.map((a) => a.icu_ftp));
      expect(ftpValues.size).toBeGreaterThan(3);
    });

    vaultIt('ride load has a visible dip from illness block - not monotonically increasing', () => {
      const perDay = new Map<string, number>();
      demoActivities.forEach((a) => {
        const day = a.start_date_local.slice(0, 10);
        perDay.set(day, (perDay.get(day) ?? 0) + (a.icu_training_load ?? 0));
      });
      const days = [...perDay.keys()].sort();
      const windows: number[] = [];
      for (let i = 0; i + 28 <= days.length; i++) {
        windows.push(days.slice(i, i + 28).reduce((sum, d) => sum + (perDay.get(d) ?? 0), 0));
      }
      const hasDecline = windows.some((w, i) => i >= 10 && w < windows[i - 10] - 100);
      expect(hasDecline).toBe(true);
    });

    vaultIt('activity count per week varies - irregular cadence', () => {
      const weekCounts = new Map<string, number>();
      const dateBased = demoActivities.filter(
        (a) => !a.id.startsWith('demo-test-') && !a.id.startsWith('demo-stress-')
      );
      dateBased.forEach((a) => {
        const d = new Date(a.start_date_local);
        const weekKey = `${d.getFullYear()}-W${Math.floor((d.getMonth() * 30 + d.getDate()) / 7)}`;
        weekCounts.set(weekKey, (weekCounts.get(weekKey) || 0) + 1);
      });
      const counts = [...weekCounts.values()];
      const min = Math.min(...counts);
      const max = Math.max(...counts);
      expect(max - min).toBeGreaterThanOrEqual(3);
    });

    vaultIt('GPS coordinates vary between activities on the same route', () => {
      const rioRuns = demoActivities.filter(
        (a: ApiActivity & { _routeId?: string }) =>
          (a as { _routeId?: string })._routeId === 'route-rio-run-1' &&
          !a.id.startsWith('demo-test-') &&
          !a.id.startsWith('demo-stress-')
      );
      if (rioRuns.length < 2) return;
      const map1 = getActivityMap(rioRuns[0].id);
      const map2 = getActivityMap(rioRuns[1].id);
      if (!map1?.latlngs || !map2?.latlngs) return;
      const coordsDiffer =
        map1.latlngs.length !== map2.latlngs.length ||
        map1.latlngs.some((c, i) => c[0] !== map2.latlngs![i][0] || c[1] !== map2.latlngs![i][1]);
      expect(coordsDiffer).toBe(true);
    });

    vaultIt('zone distributions differ between session types', () => {
      const rides = demoActivities.filter(
        (a) => (a.type === 'Ride' || a.type === 'VirtualRide') && a.icu_zone_times
      );
      if (rides.length < 5) return;
      const z2Percentages = rides.slice(0, 10).map((a) => {
        const total = a.icu_zone_times!.reduce((s, z) => s + z.secs, 0);
        const z2 = a.icu_zone_times!.find((z) => z.id === 'Z2')?.secs || 0;
        return total > 0 ? z2 / total : 0;
      });
      const min = Math.min(...z2Percentages);
      const max = Math.max(...z2Percentages);
      expect(max - min).toBeGreaterThan(0.1);
    });

    vaultIt('weight trends downward during training season - not periodic sine wave', () => {
      const wellness = fixtures.wellness;
      const firstQuarterAvg = wellness.slice(0, 90).reduce((s, w) => s + (w.weight ?? 75), 0) / 90;
      const thirdQuarterAvg =
        wellness.slice(180, 270).reduce((s, w) => s + (w.weight ?? 75), 0) / 90;
      expect(firstQuarterAvg).toBeGreaterThan(thirdQuarterAvg);
    });

    vaultIt('stress test demo-stress-0 has the fastest time', () => {
      const stressActivities = demoActivities
        .filter((a) => a.id.startsWith('demo-stress-'))
        .sort((a, b) => {
          const numA = parseInt(a.id.split('-')[2], 10);
          const numB = parseInt(b.id.split('-')[2], 10);
          return numA - numB;
        });
      expect(stressActivities.length).toBe(20);
      const fastest = stressActivities[0];
      stressActivities.slice(1).forEach((a) => {
        expect(a.moving_time).toBeGreaterThanOrEqual(fastest.moving_time);
      });
    });

    vaultIt('stable test activities exist with correct IDs and types', () => {
      const expected = [
        { id: 'demo-test-0', type: 'Ride' },
        { id: 'demo-test-1', type: 'Run' },
        { id: 'demo-test-2', type: 'VirtualRide' },
        { id: 'demo-test-3', type: 'Hike' },
        { id: 'demo-test-4', type: 'Swim' },
        { id: 'demo-test-5', type: 'Run' },
        { id: 'demo-test-6', type: 'WeightTraining' },
        { id: 'demo-test-8', type: 'Run' },
        { id: 'demo-test-9', type: 'Swim' },
      ];
      expected.forEach(({ id, type }) => {
        const found = demoActivities.find((a) => a.id === id);
        expect(found).toBeDefined();
        expect(found!.type).toBe(type);
      });
    });

    /**
     * The engine settles a weekly strength session from the id alone, so a name the
     * fixture gives it outside this shape leaves the Strength tab empty in demo.
     */
    it('every weekly strength session carries an id the engine settles', () => {
      const strength = demoActivities.filter((a) => a.type === 'WeightTraining');
      const weekly = strength.filter((a) => a.id.startsWith('demo-strength-'));
      expect(weekly.length).toBeGreaterThan(0);
      for (const a of weekly) {
        expect(a.id).toMatch(/^demo-strength-(push|pull|legs)-[0-7]$/);
      }
      expect(new Set(weekly.map((a) => a.id)).size).toBe(weekly.length);
    });
  });
});

describe('activity-classification', () => {
  describe('sortByDateId', () => {
    vaultIt('sorts by date id without mutating the source, and handles empty input', () => {
      const items = [
        { id: '2024-01-15', value: 3 },
        { id: '2024-01-10', value: 1 },
        { id: '2024-01-20', value: 4 },
        { id: '2024-01-12', value: 2 },
      ];
      const originalOrder = items.map((i) => i.id);

      const sorted = sortByDateId(items);

      expect(sorted.map((i) => i.id)).toEqual([
        '2024-01-10',
        '2024-01-12',
        '2024-01-15',
        '2024-01-20',
      ]);
      expect(items.map((i) => i.id)).toEqual(originalOrder);
      expect(sortByDateId([])).toEqual([]);
    });
  });

  describe('type classification', () => {
    // The name says what every caller asks: pace or speed. A walk is a pace, so
    // it belongs here, and it is not a run.
    it('classifies the sports shown in pace', () => {
      for (const type of ['Run', 'VirtualRun', 'Walk', 'Hike', 'TrailRun', 'Treadmill'] as const) {
        expect(isPaceSport(type)).toBe(true);
      }
      for (const type of ['Ride', 'Swim', 'Workout'] as const) {
        expect(isPaceSport(type)).toBe(false);
      }
    });

    // Every cycling type the engine's taxonomy names, read from the generated
    // copy so a sport added in Rust is asserted here without a hand edit.
    vaultIt('classifies every cycling type the engine counts', () => {
      expect(SPORT_FAMILIES.cycling).toContain('EBikeRide');
      for (const type of SPORT_FAMILIES.cycling) {
        expect(isCyclingActivity(type as ActivityType)).toBe(true);
      }
      for (const type of ['Run', 'Swim', 'Walk', 'Rowing'] as const) {
        expect(isCyclingActivity(type)).toBe(false);
      }
      expect(isCyclingActivity('Unicycle' as ActivityType)).toBe(false);
      expect(isCyclingActivity('' as ActivityType)).toBe(false);
    });

    // Power is a wider question than cycling: a rower's effort is watts too,
    // and the activity chart already opens a row on power.
    vaultIt('says which sports measure power', () => {
      for (const type of SPORT_FAMILIES.cycling) {
        expect(measuresPower(type as ActivityType)).toBe(true);
      }
      expect(measuresPower('Rowing')).toBe(true);
      expect(measuresPower('VirtualRow')).toBe(true);
      for (const type of ['Run', 'Swim', 'Walk', 'Hike', 'Yoga'] as const) {
        expect(measuresPower(type)).toBe(false);
      }
      expect(measuresPower('' as ActivityType)).toBe(false);
    });

    vaultIt('reads pace membership from the same taxonomy', () => {
      for (const type of [...SPORT_FAMILIES.running, ...SPORT_FAMILIES.walking]) {
        expect(isPaceSport(type as ActivityType)).toBe(true);
      }
      for (const type of SPORT_FAMILIES.swimming) {
        expect(isSwimmingActivity(type as ActivityType)).toBe(true);
        expect(isPaceSport(type as ActivityType)).toBe(false);
      }
    });
  });

  describe('countsCadenceInSteps', () => {
    it('is true on foot and false on a bike or in the water', () => {
      expect(countsCadenceInSteps('Run')).toBe(true);
      expect(countsCadenceInSteps('Hike')).toBe(true);
      expect(countsCadenceInSteps('Ride')).toBe(false);
      expect(countsCadenceInSteps('Swim')).toBe(false);
    });
  });

  describe('readsAsPace', () => {
    it('is true for every pace sport and every swimming sport, false for the rest', () => {
      for (const type of ACTIVITY_TYPES) {
        const expected =
          isPaceSport(type as ActivityType) || isSwimmingActivity(type as ActivityType);
        expect(readsAsPace(type as ActivityType)).toBe(expected);
      }
      expect(readsAsPace('Run' as ActivityType)).toBe(true);
      expect(readsAsPace('Swim' as ActivityType)).toBe(true);
      expect(readsAsPace('Ride' as ActivityType)).toBe(false);
    });
  });
});
