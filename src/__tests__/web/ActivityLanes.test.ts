import {
  lanesFor,
  defaultOffLanes,
  recordedLanes,
} from '../../../web/connect/charts/ActivityLanes';
import type { ChartData } from '../../../web/connect/chart';

const unitOf = (unit: Parameters<typeof lanesFor>[0], key: string) =>
  lanesFor(unit).find((lane) => lane.key === key)?.unit;

const data = (series: Record<string, number[]>): ChartData => ({
  time: [0, 1, 2],
  distance: [0, 3, 6],
  series,
});

const keys = (...args: Parameters<typeof recordedLanes>) =>
  recordedLanes(...args).map((lane) => lane.key);

/**
 * Scenario: the activity chart draws a cadence lane for a sport whose cadence
 * is steps or strokes a minute, not revolutions.
 *
 * Expected behaviour: the lane's unit follows the activity's cadence unit,
 * `spm` for steps and strokes a minute and `rpm` for revolutions or when the
 * unit is not known yet. Other lanes keep their own units.
 */

describe('cadence lane unit', () => {
  it.each([
    ['stepsPerMinute', 'spm'],
    ['strokesPerMinute', 'spm'],
    ['rpm', 'rpm'],
    [undefined, 'rpm'],
  ] as const)('%s reads %s', (unit, label) => {
    expect(unitOf(unit, 'cadence')).toBe(label);
  });

  vaultIt('leaves the other lanes alone', () => {
    expect(unitOf('stepsPerMinute', 'watts')).toBe('W');
  });
});

describe('connectRecordingLanes', () => {
  /**
   * Scenario: the recording page draws the streams of the engine activity it
   * was written under, through the lane stack the activity page uses.
   *
   * Expected behaviour: a recording gets one lane per stream its activity
   * carries, in the stack's order, a pace lane for a run, and no lane when the
   * activity has no streams or the recording has no engine activity.
   */

  describe('recording lanes', () => {
    it('has one lane per recorded stream, in stack order', () => {
      const streams = data({ watts: [100, 110, 120], altitude: [5, 6, 7], heartrate: [] });
      expect(keys(streams, 'Ride', undefined)).toEqual(['altitude', 'watts']);
    });

    it('adds a pace lane for a run and none for a ride', () => {
      const streams = data({ velocity: [3, 3, 3] });
      expect(keys(streams, 'Run', undefined)).toContain('pace');
      expect(keys(streams, 'Ride', undefined)).not.toContain('pace');
    });

    vaultIt('draws the cadence lane in steps for a run', () => {
      const [lane] = recordedLanes(data({ cadence: [80, 82, 84] }), 'Run', 'stepsPerMinute');
      expect(lane?.unit).toBe('spm');
    });

    vaultIt('has no lanes without streams', () => {
      expect(keys(null, 'Ride', undefined)).toEqual([]);
      expect(keys(data({}), 'Ride', undefined)).toEqual([]);
    });
  });

  describe('lanes drawn on first view', () => {
    vaultIt('keeps four lanes on and the rest off, skipping a lane the activity lacks', () => {
      const all = ['altitude', 'heartrate', 'watts', 'velocity', 'cadence', 'grade'];
      expect([...defaultOffLanes(all)].sort()).toEqual(['cadence', 'grade']);
      const noPower = ['altitude', 'heartrate', 'velocity', 'cadence', 'grade'];
      expect([...defaultOffLanes(noPower)].sort()).toEqual(['grade']);
    });

    vaultIt('turns nothing off when four or fewer lanes exist', () => {
      expect(defaultOffLanes(['altitude', 'watts']).size).toBe(0);
    });
  });
});
