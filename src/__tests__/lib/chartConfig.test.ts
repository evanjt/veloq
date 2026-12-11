import {
  CHART_CONFIGS,
  getAvailableCharts,
  type ChartTypeId,
} from '@/features/activity/lib/chartConfig';
import type { ActivityStreams, ActivityType } from '@/types';
import {
  streamsFromArrays as streamsOf,
  streamsFromArrays,
  type StreamArrays,
} from '@/features/activity/lib/streams';
import {
  laneReadout,
  buildChartData,
  LANE_AXIS_HEIGHT,
  LANE_PLOT_HEIGHT,
  LANE_TITLE_HEIGHT,
  laneStack,
} from '@/features/stats/lib/combinedPlotData';
import { ABSENT } from '@/shared/format/absent';
import { I18nManager } from 'react-native';

function idle(id: ChartTypeId, streams: StreamArrays) {
  const config = CHART_CONFIGS[id];
  const rawData = config.getStream?.(streamsFromArrays(streams)) ?? [];
  return laneReadout(config, rawData, null, true);
}

describe('chart-data-pipeline', () => {
  describe('stream unit conversion', () => {
    it('getStream converts raw stream units for each chart', () => {
      // speed: m/s → km/h
      expect(CHART_CONFIGS.speed.getStream!(streamsOf({ velocity_smooth: [1, 10] }))).toEqual(
        new Float64Array([3.6, 36])
      );
      // distance: meters → km
      expect(CHART_CONFIGS.distance.getStream!(streamsOf({ distance: [0, 1000, 5000] }))).toEqual(
        new Float64Array([0, 1, 5])
      );
      // wbal: joules → kJ
      expect(CHART_CONFIGS.wbal.getStream!(streamsOf({ wbal: [20000, 15500, 0, -1000] }))).toEqual(
        new Float64Array([20, 15.5, 0, -1])
      );
    });

    it('pace getStream converts m/s to min/km, guarding zero', () => {
      const data = CHART_CONFIGS.pace.getStream!(streamsOf({ velocity_smooth: [5, 0] }));
      expect(data![0]).toBeCloseTo(1000 / 5 / 60, 5);
      expect(data![1]).toBe(0);
    });

    it('speed convertToImperial converts km/h to mph', () => {
      expect(CHART_CONFIGS.speed.convertToImperial!(100)).toBeCloseTo(62.1371, 1);
    });

    it('pace formatValue formats minutes:seconds', () => {
      expect(CHART_CONFIGS.pace.formatValue!(4.5, true)).toBe('4:30');
      expect(CHART_CONFIGS.pace.formatValue!(3.0833, true)).toBe('3:05');
    });
  });

  describe('available charts filtering', () => {
    it('includes charts whose stream is present and excludes the rest', () => {
      const streams = streamsOf({
        watts: [100, 200, 300],
        heartrate: [120, 130, 140],
        velocity_smooth: [3, 4, 5],
      });
      const ids = getAvailableCharts(streams, 'Ride').map((c) => c.id);
      for (const id of ['power', 'heartrate', 'speed']) {
        expect(ids).toContain(id);
      }
      for (const id of ['elevation', 'temp', 'wbal', 'gap']) {
        expect(ids).not.toContain(id);
      }
    });

    vaultIt('returns empty for empty streams', () => {
      expect(getAvailableCharts({}, 'Ride')).toHaveLength(0);
    });

    vaultIt('excludes power and elevation when only heartrate is present', () => {
      const ids = getAvailableCharts(streamsOf({ heartrate: [120, 130] }), 'Ride').map((c) => c.id);
      expect(ids).toContain('heartrate');
      expect(ids).not.toContain('power');
      expect(ids).not.toContain('elevation');
    });

    it('excludes non-primary charts (distance, moving_time, elapsed_time)', () => {
      const streams = streamsOf({
        distance: [0, 100, 200],
        altitude: [100, 200, 300],
      });
      const ids = getAvailableCharts(streams, 'Ride').map((c) => c.id);
      // altitude maps to elevation (primary), distance is not primary
      expect(ids).toContain('elevation');
      for (const id of ['distance', 'moving_time', 'elapsed_time']) {
        expect(ids).not.toContain(id);
      }
    });

    it('gates optional charts on the presence of their backing stream', () => {
      // GAP is sourced from intervals.icu's `ga_velocity` stream, converted to
      // min/km at parse time. The chip shows iff `streams.gap` is populated.
      const presence: [keyof ActivityStreams, ActivityStreams, ActivityStreams][] = [
        [
          'temp',
          streamsOf({ heartrate: [120, 130], temp: [18, 19] }),
          streamsOf({ heartrate: [120, 130] }),
        ],
        [
          'wbal',
          streamsOf({ watts: [100, 200], wbal: [20000, 19900] }),
          streamsOf({ watts: [100, 200] }),
        ],
        [
          'gap',
          streamsOf({ velocity_smooth: [3, 4], gap: [4.5, 4.3] }),
          streamsOf({ velocity_smooth: [3, 4] }),
        ],
      ];
      for (const [id, withStream, withoutStream] of presence) {
        expect(getAvailableCharts(withStream, 'Run').map((c) => c.id)).toContain(id);
        expect(getAvailableCharts(withoutStream, 'Run').map((c) => c.id)).not.toContain(id);
      }
    });
  });

  describe('speed or pace by sport', () => {
    const moving = streamsOf({ heartrate: [120, 130, 140], velocity_smooth: [3, 4, 5] });
    const offered = (type: ActivityType) => getAvailableCharts(moving, type).map((c) => c.id);

    it('offers pace and not speed for a run', () => {
      expect(offered('Run')).toContain('pace');
      expect(offered('Run')).not.toContain('speed');
    });

    it('offers pace and not speed for a walk and a hike', () => {
      for (const type of ['Walk', 'Hike'] as const) {
        expect(offered(type)).toContain('pace');
        expect(offered(type)).not.toContain('speed');
      }
    });

    it('offers pace per 100 and not speed for a swim', () => {
      expect(offered('Swim')).toContain('pace');
      expect(offered('Swim')).not.toContain('speed');
      const swimPace = getAvailableCharts(moving, 'Swim').find((c) => c.id === 'pace');
      expect(swimPace?.unit).toBe('/100m');
    });

    it('offers speed and not pace for a ride', () => {
      expect(offered('Ride')).toContain('speed');
      expect(offered('Ride')).not.toContain('pace');
    });

    vaultIt('never offers both, whatever the sport', () => {
      for (const type of [
        'Run',
        'Ride',
        'Swim',
        'Walk',
        'Rowing',
        'AlpineSki',
        'Workout',
      ] as const) {
        const ids = offered(type);
        expect(ids.includes('speed') && ids.includes('pace')).toBe(false);
      }
    });
  });
});

/**
 * Scenario: the engine's streams carry NaN where a sensor dropped out.
 *
 * Expected behaviour: a dropout is excluded from every lane readout. It
 * neither pulls the mean towards 0 nor differences into elevation gain.
 */

describe('stream null handling', () => {
  it('averages heart rate over the samples the strap recorded', () => {
    expect(idle('heartrate', { heartrate: [NaN, 150, 160, 170] }).value).toBe('160');
  });

  vaultIt('reads the absent mark when every sample is a dropout', () => {
    expect(idle('heartrate', { heartrate: [NaN, NaN] }).value).toBe(ABSENT);
  });
});

const SAMPLES = 600;

function kilnRide(): ActivityStreams {
  const time = Float64Array.from({ length: SAMPLES }, (_, i) => i);
  return {
    time,
    distance: time.map((t) => t * 8),
    watts: time.map((t) => 180 + (t % 40)),
    heartrate: time.map((t) => 120 + (t % 30)),
    altitude: time.map((t) => 400 + Math.sin(t / 50) * 30),
    grade_smooth: time.map((t) => Math.sin(t / 40) * 6),
    velocity_smooth: time.map((t) => (t % 100 < 10 ? 0 : 3 + (t % 5) * 0.1)),
  };
}

function lanes(selected: Parameters<typeof buildChartData>[1]) {
  return buildChartData(kilnRide(), selected, CHART_CONFIGS, true, 'distance', 300);
}

const watts = [200, 210, 220, 230];

const altitude = [500, 510, 505, 530];

describe('activityStreamLanes', () => {
  /**
   * Scenario: an activity's streams are drawn one lane each, on a shared
   * distance axis.
   *
   * Expected behaviour: every lane is drawn in its own unit at its own extent,
   * so no two streams share a scale; a quantity that starts at zero is drawn
   * from zero, grade spans zero either side, and a lane stack given a height
   * shares it out between its lanes.
   */

  describe('the activity stream lanes', () => {
    it('give power, heart rate and elevation each their own extent, never a shared one', () => {
      const { seriesInfo } = lanes(['power', 'heartrate', 'elevation']);
      const domainOf = (id: string) => seriesInfo.find((s) => s.id === id)?.domain;

      expect(seriesInfo.map((s) => s.id)).toEqual(['power', 'heartrate', 'elevation']);
      expect(domainOf('power')).toEqual([0, 219]);
      expect(domainOf('heartrate')).toEqual([120, 149]);
      const [low, high] = domainOf('elevation')!;
      expect(low).toBeCloseTo(370, 0);
      expect(high).toBeCloseTo(430, 0);
      expect(domainOf('power')).not.toEqual(domainOf('heartrate'));
    });

    it('carry each stream in its own unit rather than squeezed to a shared 0 to 1', () => {
      const { chartData, indexMap } = lanes(['power', 'heartrate']);
      const watts = kilnRide().watts!;

      expect(chartData.length).toBeGreaterThan(0);
      chartData.forEach((point, i) => {
        expect(point.power).toBe(watts[indexMap[i]]);
      });
      expect(Math.max(...chartData.map((p) => p.heartrate))).toBe(149);
    });

    it('draw grade either side of zero', () => {
      const [low, high] = lanes(['grade']).seriesInfo[0].domain;
      expect(low).toBeLessThan(0);
      expect(high).toBeGreaterThan(0);
      expect(lanes(['grade']).seriesInfo[0].kind).toBe('signed');
    });

    vaultIt('draw elevation and temperature as context and every other stream as a line', () => {
      const { seriesInfo } = lanes(['elevation', 'power', 'heartrate']);
      expect(seriesInfo.map((s) => s.kind)).toEqual(['context', 'line', 'line']);
    });

    it('leave a pace lane its moving extent, the stops out of it', () => {
      const { seriesInfo, chartData } = lanes(['pace']);
      const [fastest, slowest] = seriesInfo[0].domain;

      // 3.4 m/s is 4:54 /km and 3.0 m/s is 5:33 /km; a stop would be hours.
      expect(fastest).toBeCloseTo(1000 / 3.4 / 60, 2);
      expect(slowest).toBeCloseTo(1000 / 3 / 60, 2);
      expect(chartData.some((p) => Number.isNaN(p.pace))).toBe(true);
    });

    it('give a flat stream a span, so its line is drawn rather than collapsed', () => {
      const time = Float64Array.from({ length: 10 }, (_, i) => i);
      const streams = { time, distance: time.map((t) => t * 10), heartrate: time.map(() => 140) };
      const [low, high] = buildChartData(
        streams,
        ['heartrate'],
        CHART_CONFIGS,
        true,
        'distance',
        300
      ).seriesInfo[0].domain;

      expect(low).toBeLessThan(140);
      expect(high).toBeGreaterThan(140);
    });
  });

  describe('the lane stack', () => {
    vaultIt('draws each lane at the lane height under its title when the page scrolls', () => {
      expect(laneStack(3)).toEqual({
        plotHeight: LANE_PLOT_HEIGHT,
        height: 3 * (LANE_TITLE_HEIGHT + LANE_PLOT_HEIGHT) + LANE_AXIS_HEIGHT,
      });
    });

    vaultIt('shares a given height between three lanes and fits inside it', () => {
      const { plotHeight, height } = laneStack(3, 360);

      expect(plotHeight).toBe(Math.floor((360 - LANE_AXIS_HEIGHT - 3 * LANE_TITLE_HEIGHT) / 3));
      expect(height).toBeLessThanOrEqual(360);
    });

    vaultIt('gives one lane the whole height it is given', () => {
      expect(laneStack(1, 200).plotHeight).toBe(200 - LANE_AXIS_HEIGHT - LANE_TITLE_HEIGHT);
    });

    vaultIt('takes a title grown by the text size out of the shared height', () => {
      expect(laneStack(2, 300, 24).plotHeight).toBe(Math.floor((300 - LANE_AXIS_HEIGHT - 48) / 2));
    });
  });
});

describe('laneReadout', () => {
  /**
   * Scenario: each stream lane's title carries a value, the activity's average
   * at rest and the sample under the finger while scrubbing.
   *
   * Expected behaviour: idle, a line lane reads its average with the average
   * mark and elevation reads nothing, its altitude showing only under a scrub; a
   * scrub reads the sample with no mark, and the absent mark past the samples.
   */

  describe('a lane readout', () => {
    it('reads a power lane at rest as its average, marked so', () => {
      expect(laneReadout(CHART_CONFIGS.power, watts, null, true)).toEqual({
        mark: 'average',
        value: '215',
        unit: 'W',
      });
    });

    it('reads elevation at rest as nothing, since the climb is in the activity summary', () => {
      for (const isMetric of [true, false]) {
        expect(laneReadout(CHART_CONFIGS.elevation, altitude, null, isMetric)).toEqual({
          mark: null,
          value: '',
          unit: '',
        });
      }
    });

    it('reads the scrubbed sample with no mark', () => {
      expect(laneReadout(CHART_CONFIGS.power, watts, 2, true)).toEqual({
        mark: null,
        value: '220',
        unit: 'W',
      });
      expect(laneReadout(CHART_CONFIGS.elevation, altitude, 3, true)).toEqual({
        mark: null,
        value: '530',
        unit: 'm',
      });
    });

    vaultIt('reads the absent mark for a scrub past the samples or before them', () => {
      expect(laneReadout(CHART_CONFIGS.power, watts, 4, true).value).toBe(ABSENT);
      expect(laneReadout(CHART_CONFIGS.power, watts, -1, true).value).toBe(ABSENT);
      expect(laneReadout(CHART_CONFIGS.power, watts, 4, true).mark).toBeNull();
    });

    vaultIt('reads the absent mark for a dropout under the scrub', () => {
      expect(laneReadout(CHART_CONFIGS.power, [200, NaN, 210], 1, true).value).toBe(ABSENT);
    });

    vaultIt('reads the absent mark at rest when the stream has no sample to average', () => {
      expect(laneReadout(CHART_CONFIGS.heartrate, [NaN, NaN], null, true)).toEqual({
        mark: 'average',
        value: ABSENT,
        unit: 'bpm',
      });
    });

    it('keeps a signed grade with its digits under a right-to-left layout', () => {
      const wasRtl = I18nManager.isRTL;
      I18nManager.isRTL = true;
      try {
        expect(laneReadout(CHART_CONFIGS.grade, [-0.2, 1], 0, true).value).toBe('⁨-0.2⁩');
      } finally {
        I18nManager.isRTL = wasRtl;
      }
    });
  });

  describe('a lane readout with the engine average', () => {
    const heartRate = [140, 141, 142, 142.6];

    it('reads the engine average at rest rather than the mean of the samples', () => {
      expect(laneReadout(CHART_CONFIGS.heartrate, heartRate, null, true, 142).value).toBe('142');
      expect(laneReadout(CHART_CONFIGS.heartrate, heartRate, null, true).value).toBe('141');
    });

    it('keeps the scrubbed sample as the sample', () => {
      expect(laneReadout(CHART_CONFIGS.heartrate, heartRate, 0, true, 142).value).toBe('140');
    });

    it('reads the engine average where the stream has no samples to average', () => {
      expect(laneReadout(CHART_CONFIGS.heartrate, [NaN], null, true, 142).value).toBe('142');
    });
  });
});
