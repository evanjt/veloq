/**
 * Scenario: a lane's idle readout and its dashed line read the engine's
 * average for the stream, in the chart's own units.
 *
 * Expected behaviour: heart rate, power and cadence pass through; speed is
 * km/h and pace minutes per km from the engine's shown speed; a stream the
 * engine has no average for is absent.
 */

import { engineLaneAverages } from '@/features/activity/lib/laneAverages';

describe('engineLaneAverages', () => {
  it('passes heart rate, power and cadence through', () => {
    expect(
      engineLaneAverages({ avgHr: 142, avgPower: 210 }, { averageCadence: 88 } as never)
    ).toEqual({ heartrate: 142, power: 210, cadence: 88 });
  });

  it('converts the shown speed to km/h and to minutes per kilometre', () => {
    const averages = engineLaneAverages({}, { shownAverageSpeed: 5 } as never);
    expect(averages.speed).toBeCloseTo(18, 6);
    expect(averages.pace).toBeCloseTo(1000 / 5 / 60, 6);
  });

  it('leaves out what the engine has no average for', () => {
    expect(engineLaneAverages({ avgHr: null, avgPower: 0 }, undefined)).toEqual({});
  });
});
