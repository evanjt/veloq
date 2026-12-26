import { lanesFor, recordedLanes, withPace } from '../../../web/connect/charts/ActivityLanes';
import type { ChartData } from '../../../web/connect/chart';
import { setUnitSystem } from '../../../web/connect/format';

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
  });
});

describe('lanes in the imperial unit system', () => {
  afterEach(() => setUnitSystem('metric'));

  /**
   * Scenario: an athlete who reads miles has the chart's lanes drawn in the
   * distance axis' unit system.
   *
   * Expected behaviour: speed reads mph, pace and GAP min/mi, elevation ft and
   * temperature °F, with values converted; GAP is written as minutes and
   * seconds in either system.
   */
  it('names and converts the speed, pace, gap, elevation and temperature lanes', () => {
    setUnitSystem('imperial');
    const lane = (key: string) => lanesFor(undefined).find((l) => l.key === key)!;
    expect(lane('velocity').unit).toBe('mph');
    expect(lane('velocity').convert?.(10)).toBeCloseTo(22.369, 2);
    expect(lane('pace').unit).toBe('min/mi');
    expect(lane('pace').convert?.(5)).toBeCloseTo(8.047, 2);
    expect(lane('gap').unit).toBe('min/mi');
    expect(lane('altitude').unit).toBe('ft');
    expect(lane('altitude').convert?.(100)).toBeCloseTo(328.084, 2);
    expect(lane('temp').unit).toBe('°F');
    expect(lane('temp').convert?.(20)).toBeCloseTo(68, 5);
  });

  it('writes a gap as minutes and seconds in both systems', () => {
    expect(
      lanesFor(undefined)
        .find((l) => l.key === 'gap')
        ?.format?.(5.4)
    ).toBe('5:24');
    setUnitSystem('imperial');
    expect(
      lanesFor(undefined)
        .find((l) => l.key === 'gap')
        ?.format?.(5.4)
    ).toBe('5:24');
  });

  it('keeps metric units when the system is metric', () => {
    expect(unitOf(undefined, 'velocity')).toBe('km/h');
    expect(unitOf(undefined, 'pace')).toBe('min/km');
    expect(unitOf(undefined, 'altitude')).toBe('m');
  });
});

describe('a swim chart', () => {
  it('draws a pace lane in minutes per 100 m, or per 100 yd', () => {
    const streams = {
      time: [0, 1, 2],
      distance: [0, 1, 2],
      series: { velocity: [1, 1, 1] },
    } as ChartData;
    const paced = withPace(streams, 'Swim');
    expect(paced?.series['pace']?.[0]).toBeCloseTo(100 / 1 / 60);
    expect(recordedLanes(streams, 'Swim', undefined).find((l) => l.key === 'pace')?.unit).toBe(
      'min/100 m'
    );
    setUnitSystem('imperial');
    try {
      const lane = recordedLanes(streams, 'Swim', undefined).find((l) => l.key === 'pace');
      expect(lane?.unit).toBe('min/100 yd');
      expect(lane?.convert?.(2)).toBeCloseTo(1.8288);
    } finally {
      setUnitSystem('metric');
    }
  });
});

describe('a stop has no pace', () => {
  it('leaves a near-stopped sample out of the pace and grade adjusted lanes', () => {
    const streams = {
      time: [0, 1, 2, 3],
      distance: [0, 3, 6, 9],
      series: { velocity: [3, 3, 0.05, 3], gap: [5, 5, 5, 5] },
    } as ChartData;
    const paced = withPace(streams, 'Run');
    const pace = paced?.series['pace'] ?? [];
    expect(pace[0]).toBeCloseTo(1000 / 3 / 60);
    expect(Number.isNaN(pace[2])).toBe(true);
    expect(Math.max(...pace.filter(Number.isFinite))).toBeLessThan(10);
  });

  it('leaves a stop out of the grade adjusted pace too', () => {
    const streams = {
      time: [0, 1, 2],
      distance: [0, 3, 6],
      series: { velocity: [3, 3, 3], gap: [5.5, 333, 5.5] },
    } as ChartData;
    const gap = withPace(streams, 'Run')?.series['gap'] ?? [];
    expect(Number.isNaN(gap[1])).toBe(true);
    expect(gap[0]).toBe(5.5);
  });

  it('keeps a stop for a ride, where 0 is a real speed', () => {
    const streams = {
      time: [0, 1],
      distance: [0, 1],
      series: { velocity: [3, 0.05] },
    } as ChartData;
    expect(withPace(streams, 'Ride')).toBe(streams);
  });
});
