import {
  sortByDateId,
  isPaceSport,
  readsAsPace,
  isSwimmingActivity,
  countsCadenceInSteps,
} from '@/shared/activity/activityUtils';
import { fixtures, getActivityStreams } from '@/shared/demo/activity';
import { DEMO_REFERENCE_DATE } from '@/shared/demo/random';
import { ACTIVITY_TYPES } from '@/shared/native/sportTaxonomy.generated';
import type { ActivityType } from '@/types';

const demoActivities = fixtures.activities;

describe('demoData', () => {
  /**
   * Integration tests using actual demo data.
   * Verifies the full data pipeline works with realistic fixtures,
   * and that fixtures themselves remain shape-valid, unique, and deterministic.
   */

  describe('Demo data integrity', () => {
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
