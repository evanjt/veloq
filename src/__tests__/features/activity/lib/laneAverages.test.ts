/**
 * Scenario: a lane's idle readout and its dashed line read the engine's
 * average for the stream, in the chart's own units.
 *
 * Expected behaviour: heart rate, power and cadence pass through; speed is
 * km/h and pace is the shown speed on the pace lane's own basis, minutes per
 * kilometre for a run and minutes per 100 m for a swim; a stream the engine
 * has no average for is absent.
 */

import { chartConfigsFor } from '@/features/activity/lib/chartConfig';
import { engineLaneAverages } from '@/features/activity/lib/laneAverages';
import { laneReadout } from '@/features/activity/lib/streamLanes';

describe('engineLaneAverages', () => {
  it('passes heart rate, power and cadence through', () => {
    expect(
      engineLaneAverages(
        { avgHr: 142, avgPower: 210 },
        { averageCadence: 88 } as never,
        chartConfigsFor('Run')
      )
    ).toEqual({ heartrate: 142, power: 210, cadence: 88 });
  });

  it('converts the shown speed to km/h and to minutes per kilometre for a run', () => {
    const averages = engineLaneAverages(
      {},
      { shownAverageSpeed: 5 } as never,
      chartConfigsFor('Run')
    );
    expect(averages.speed).toBeCloseTo(18, 6);
    expect(averages.pace).toBeCloseTo(1000 / 5 / 60, 6);
  });

  it('converts the shown speed to minutes per 100 m for a swim', () => {
    const averages = engineLaneAverages(
      {},
      { shownAverageSpeed: 1 } as never,
      chartConfigsFor('Swim')
    );
    expect(averages.pace).toBeCloseTo(100 / 1 / 60, 6);
  });

  it('reads a swim at rest on its per-100 lane, not the per-km figure', () => {
    const configs = chartConfigsFor('Swim');
    const averages = engineLaneAverages({}, { shownAverageSpeed: 1.5 } as never, configs);
    const readout = laneReadout(configs.pace, [], null, true, averages.pace);
    expect(readout.value).toBe('1:07');
    expect(readout.average).toBeCloseTo(100 / 1.5 / 60, 6);
  });

  it('leaves pace out when the pace lane has no pace basis to convert with', () => {
    const configs = chartConfigsFor('Run');
    const withoutPaceMotion = { ...configs, pace: { ...configs.pace } };
    delete withoutPaceMotion.pace.motion;
    const averages = engineLaneAverages(
      {},
      { shownAverageSpeed: 5 } as never,
      withoutPaceMotion
    );
    expect(averages.speed).toBeCloseTo(18, 6);
    expect(averages.pace).toBeUndefined();
  });

  it('leaves out what the engine has no average for', () => {
    expect(
      engineLaneAverages({ avgHr: null, avgPower: 0 }, undefined, chartConfigsFor('Run'))
    ).toEqual({});
  });
});
