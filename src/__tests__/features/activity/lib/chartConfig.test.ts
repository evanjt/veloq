import {
  CHART_CONFIGS,
  getAvailableCharts,
  type ChartTypeId,
  chartConfigsFor,
  type ChartConfig,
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
  LANE_TITLE_HEIGHT,
  laneStack,
  formatScrubValue,
  seriesAverage,
  shadedBands,
  bandUnderScrub,
  type IntervalBand,
} from '@/features/activity/lib/streamLanes';
import { ABSENT } from '@/shared/format/absent';
import { I18nManager } from 'react-native';
import { paceMinutesFromSample, paceMinutesFromSpeed } from '@/shared/math/kinematics';
import { formatSpeed, formatTemperature, YARDS_100_IN_METRES } from '@/shared/format/format';
import { stoppedSpeedMs } from '@/features/recording/light';
import { getActivityStreams } from '@/shared/demo/activity';

function idle(id: ChartTypeId, streams: StreamArrays) {
  const config = CHART_CONFIGS[id];
  const rawData = config.getStream?.(streamsFromArrays(streams)) ?? [];
  return laneReadout(config, rawData, null, true);
}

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

function streamsWithGap() {
  return streamsOf({
    heartrate: [150, NaN, 152],
    watts: [200, NaN, 210],
    cadence: [90, NaN, 91],
    velocity_smooth: [3.0, NaN, 0],
    gap: [3.1, NaN, 3.2].map((v) => paceMinutesFromSample(v)),
  });
}

function scrub(id: keyof typeof CHART_CONFIGS, index: number, isMetric = true) {
  const config = CHART_CONFIGS[id];
  const raw = config.getStream?.(streamsWithGap()) ?? [];
  return formatScrubValue(config, raw[index], isMetric);
}

function idleChip(
  configs: Record<ChartTypeId, ChartConfig>,
  streams: ReturnType<typeof streamsOf>,
  id: ChartTypeId,
  isMetric = true
) {
  const config = configs[id];
  return laneReadout(config, config.getStream?.(streams) ?? [], null, isMetric);
}

describe('chartConfig', () => {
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
        expect(
          CHART_CONFIGS.wbal.getStream!(streamsOf({ wbal: [20000, 15500, 0, -1000] }))
        ).toEqual(new Float64Array([20, 15.5, 0, -1]));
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

      it('offers the demo ride the chips the chart-type Maestro flow taps as mandatory', () => {
        const raw = getActivityStreams('demo-test-0')!;
        const streams = streamsOf(
          Object.fromEntries(
            Object.entries(raw).filter(([key]) => key !== 'latlng')
          ) as StreamArrays
        );
        const ids = getAvailableCharts(streams, 'Ride').map((c) => c.id);
        expect(ids).toEqual(
          expect.arrayContaining(['heartrate', 'power', 'elevation', 'speed', 'cadence', 'grade'])
        );
        expect(ids).not.toContain('pace');
      });

      vaultIt('returns empty for empty streams', () => {
        expect(getAvailableCharts({}, 'Ride')).toHaveLength(0);
      });

      vaultIt('excludes power and elevation when only heartrate is present', () => {
        const ids = getAvailableCharts(streamsOf({ heartrate: [120, 130] }), 'Ride').map(
          (c) => c.id
        );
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
        const [powerLow, powerHigh] = domainOf('power')!;
        expect(powerLow).toBeGreaterThan(0);
        expect(powerLow).toBeLessThanOrEqual(180);
        expect(powerHigh).toBeGreaterThanOrEqual(219);
        const [hrLow, hrHigh] = domainOf('heartrate')!;
        expect(hrLow).toBeLessThanOrEqual(120);
        expect(hrHigh).toBeGreaterThanOrEqual(149);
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

      it('fit a power stream to round ends that do not start at zero', () => {
        const time = Float64Array.from({ length: 10 }, (_, i) => i);
        const streams = {
          time,
          distance: time.map((t) => t * 10),
          watts: Float64Array.from([150, 200, 320, 250, 180, 300, 160, 310, 220, 240]),
        };
        const [low, high] = buildChartData(streams, ['power'], CHART_CONFIGS, true, 'distance', 300)
          .seriesInfo[0].domain;

        expect(low).toBeGreaterThan(0);
        expect(low).toBeLessThanOrEqual(150);
        expect(high).toBeGreaterThanOrEqual(320);
        expect(low % 50).toBe(0);
        expect(high % 50).toBe(0);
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
        expect(fastest).toBeLessThanOrEqual(1000 / 3.4 / 60);
        expect(fastest).toBeGreaterThan(4);
        expect(slowest).toBeGreaterThanOrEqual(1000 / 3 / 60);
        expect(slowest).toBeLessThan(7);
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
      it('sizes each lane by how many are drawn when the page scrolls', () => {
        expect(laneStack(1).plotHeight).toBe(128);
        expect(laneStack(2).plotHeight).toBe(80);
        expect(laneStack(3).plotHeight).toBe(64);
        expect(laneStack(4).plotHeight).toBe(64);
        expect(laneStack(3)).toEqual({
          plotHeight: 64,
          height: 3 * (LANE_TITLE_HEIGHT + 64) + LANE_AXIS_HEIGHT,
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
        expect(laneStack(2, 300, 24).plotHeight).toBe(
          Math.floor((300 - LANE_AXIS_HEIGHT - 48) / 2)
        );
      });
    });
  });

  describe('interval bands on the lanes', () => {
    const band = (startX: number, endX: number, isWork: boolean): IntervalBand => ({
      startX,
      endX,
      bandColour: { kind: 'role', role: isWork ? 'work' : 'recovery' },
      averages: { power: isWork ? 250 : null, heartrate: null },
      isWork,
    });
    const bands = [band(0, 10, false), band(10, 20, true), band(20, 30, false), band(30, 40, true)];

    it('shades work bands only, leaving recovery unshaded', () => {
      expect(shadedBands(bands)).toEqual([bands[1], bands[3]]);
      expect(shadedBands([bands[0]])).toEqual([]);
    });

    it('names no band for the average at rest', () => {
      expect(bandUnderScrub(bands, undefined)).toBeNull();
    });

    it('names the work band holding the scrubbed x, and none over a recovery band', () => {
      expect(bandUnderScrub(bands, 15)).toBe(bands[1]);
      expect(bandUnderScrub(bands, 35)).toBe(bands[3]);
      expect(bandUnderScrub(bands, 25)).toBeNull();
      expect(bandUnderScrub(bands, 99)).toBeNull();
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
        const readout = laneReadout(CHART_CONFIGS.power, watts, null, true);
        expect(readout).toEqual({
          mark: 'average',
          value: '215',
          unit: 'W',
          average: expect.any(Number),
        });
        expect(readout.average).toBe(seriesAverage(CHART_CONFIGS.power, watts));
        expect(laneReadout(CHART_CONFIGS.power, watts, null, true, 300).average).toBe(300);
      });

      it('reads elevation at rest as nothing, since the climb is in the activity summary', () => {
        for (const isMetric of [true, false]) {
          expect(laneReadout(CHART_CONFIGS.elevation, altitude, null, isMetric)).toMatchObject({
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
          average: null,
        });
        expect(laneReadout(CHART_CONFIGS.elevation, altitude, 3, true)).toEqual({
          mark: null,
          value: '530',
          unit: 'm',
          average: null,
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
          average: null,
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
});

describe('chartScrubAndSwimPace', () => {
  /**
   * Scenario: a heart-rate strap or speed sensor drops out, so the stream carries
   * nulls, an imperial swimmer reads pace per 100 yd, and a run stops at lights.
   * Expected behaviour: the scrub chip reads the absent mark over a missing sample for every
   * metric, pace included, rather than NaN or a 0:00 pace nobody ran, and swim
   * pace per 100 yd is the speed's pace in yards. The idle
   * lane readout formats as the scrub does, and its pace is the pace of the mean moving
   * speed, so a stop neither reads as a faster pace nor stretches the axis.
   */

  describe('the scrub chip over a missing sample', () => {
    vaultIt.each(['heartrate', 'power', 'cadence', 'speed', 'pace', 'gap'] as const)(
      'reads the absent mark for %s at a null sample',
      (id) => {
        expect(scrub(id, 1)).toBe(ABSENT);
        expect(scrub(id, 1, false)).toBe(ABSENT);
      }
    );

    it('still formats the finite neighbours', () => {
      expect(scrub('heartrate', 0)).toBe('150');
      expect(scrub('power', 2)).toBe('210');
      expect(scrub('speed', 0)).toBe('10.8');
      expect(scrub('pace', 0)).toBe('5:33');
    });

    vaultIt('keeps a stop at 0 and a dropout at NaN in the pace stream', () => {
      const pace = CHART_CONFIGS.pace.getStream?.(streamsWithGap()) ?? [];
      expect(pace[2]).toBe(0);
      expect(Number.isNaN(pace[1])).toBe(true);
    });

    vaultIt('reads the absent mark over a stop and a crawl, for pace, GAP and swim pace', () => {
      const streams = streamsOf({
        velocity_smooth: [3, 3, 0, 0.05],
        gap: [3, 3, 0, 0.05].map((v) => paceMinutesFromSample(v)),
      });
      for (const isMetric of [true, false]) {
        for (const id of ['pace', 'gap'] as const) {
          const config = CHART_CONFIGS[id];
          const raw = config.getStream?.(streams) ?? [];
          expect(formatScrubValue(config, raw[2], isMetric)).toBe(ABSENT);
          expect(formatScrubValue(config, raw[3], isMetric)).toBe(ABSENT);
          expect(formatScrubValue(config, raw[0], isMetric)).not.toBe(ABSENT);
        }
        const swim = chartConfigsFor('Swim').pace;
        const raw = swim.getStream?.(streamsOf({ velocity_smooth: [1, 1, 0, 0.05] })) ?? [];
        expect(formatScrubValue(swim, raw[2], isMetric)).toBe(ABSENT);
        expect(formatScrubValue(swim, raw[3], isMetric)).toBe(ABSENT);
        expect(formatScrubValue(swim, raw[0], isMetric)).not.toBe(ABSENT);
      }
    });

    it('reads a stop as 0.0 on the speed series', () => {
      expect(scrub('speed', 2)).toBe('0.0');
    });

    it('treats a sample at the stop threshold as moving and one just under as a stop', () => {
      const at = 0.5 / 3.6;
      const pace =
        CHART_CONFIGS.pace.getStream?.(streamsOf({ velocity_smooth: [at, at * 0.99] })) ?? [];
      expect(formatScrubValue(CHART_CONFIGS.pace, pace[0], true)).not.toBe(ABSENT);
      expect(formatScrubValue(CHART_CONFIGS.pace, pace[1], true)).toBe(ABSENT);
    });

    vaultIt('draws a stopped pace sample as NaN and leaves the speed point finite', () => {
      const streams = streamsOf({ distance: [0, 3, 6, 9], velocity_smooth: [3, 3, 0, 0] });
      const { chartData } = buildChartData(
        streams,
        ['pace', 'speed'],
        CHART_CONFIGS,
        true,
        'distance',
        300
      );
      expect(chartData[0].pace).toBeCloseTo(chartData[1].pace);
      expect(Number.isNaN(chartData[2].pace)).toBe(true);
      expect(Number.isFinite(chartData[2].speed)).toBe(true);
    });

    vaultIt('reads the absent mark for an index past the end of the stream', () => {
      expect(formatScrubValue(CHART_CONFIGS.heartrate, undefined, true)).toBe(ABSENT);
    });
  });

  describe('swim pace per 100 yd', () => {
    const swim = chartConfigsFor('Swim').pace;

    it('converts 2:00 per 100 m to 1:50 per 100 yd', () => {
      expect(swim.convertToImperial?.(2.0)).toBeCloseTo(1.8288, 6);
      expect(formatScrubValue(swim, 2.0, false)).toBe('1:50');
    });

    it.each([
      [0.6, '2:47', '2:32'],
      [0.8333, '2:00', '1:50'],
      [1.0, '1:40', '1:31'],
      [1.25, '1:20', '1:13'],
      [1.6, '1:03', '0:57'],
    ])('reads %d m/s as %s per 100 m and %s per 100 yd', (speed, metric, imperial) => {
      const perHundredMetres =
        swim.getStream?.(streamsOf({ velocity_smooth: [speed] }))?.[0] ?? NaN;
      expect(formatScrubValue(swim, perHundredMetres, true)).toBe(metric);
      expect(formatScrubValue(swim, perHundredMetres, false)).toBe(imperial);
    });

    vaultIt('shares one yards constant with the swim pace chart', () => {
      expect(YARDS_100_IN_METRES).toBe(91.44);
      const perHundredMetres =
        swim.getStream?.(streamsOf({ velocity_smooth: [YARDS_100_IN_METRES / 110] }))?.[0] ?? NaN;
      expect(formatScrubValue(swim, perHundredMetres, false)).toBe('1:50');
    });

    vaultIt('labels the swim pace per 100 and leaves other sports on per km', () => {
      expect(swim.unit).toBe('/100m');
      expect(swim.unitImperial).toBe('/100yd');
      expect(chartConfigsFor('Run').pace.unit).toBe(CHART_CONFIGS.pace.unit);
    });
  });

  describe('the chart converts units as the shared formatters do', () => {
    it.each([
      [1.2, '13:53', '22:21'],
      [2.5, '6:40', '10:44'],
      [3.0, '5:33', '8:56'],
      [4.4, '3:47', '6:06'],
      [6.1, '2:44', '4:24'],
    ])('agrees at %d m/s in both unit systems', (speed, metricPace, imperialPace) => {
      const streams = streamsOf({ velocity_smooth: [speed] });
      for (const isMetric of [true, false]) {
        const kph = CHART_CONFIGS.speed.getStream?.(streams)?.[0];
        expect(
          `${formatScrubValue(CHART_CONFIGS.speed, kph, isMetric)} ${isMetric ? 'km/h' : 'mph'}`
        ).toBe(formatSpeed(speed, isMetric));
        const pace = CHART_CONFIGS.pace.getStream?.(streams)?.[0];
        expect(formatScrubValue(CHART_CONFIGS.pace, pace, isMetric)).toBe(
          isMetric ? metricPace : imperialPace
        );
      }
    });

    it('reads temperature in Fahrenheit as formatTemperature does', () => {
      for (const celsius of [-5, 0, 12.4, 30]) {
        expect(`${formatScrubValue(CHART_CONFIGS.temp, celsius, false)}°F`).toBe(
          formatTemperature(celsius, false)
        );
      }
    });
  });

  describe('the idle lane readout formats as the scrub does', () => {
    it('agrees with a scrub of the same value in both unit systems', () => {
      const streams = streamsOf({
        heartrate: [150, 150],
        altitude: [100, 100],
        temp: [12.4, 12.4],
      });
      for (const isMetric of [true, false]) {
        for (const [id, value] of [
          ['heartrate', 150],
          ['temp', 12.4],
        ] as const) {
          const chip = idleChip(CHART_CONFIGS, streams, id, isMetric);
          const scrubbed = formatScrubValue(CHART_CONFIGS[id], value, isMetric);
          expect(chip.value).toBe(scrubbed);
        }
      }
    });

    vaultIt('reads the absent mark where the formatter gives nothing, as the scrub does', () => {
      const blank = { ...CHART_CONFIGS.heartrate, formatValue: () => '' };
      const configs = { heartrate: blank } as unknown as Record<ChartTypeId, ChartConfig>;
      const chip = idleChip(configs, streamsOf({ heartrate: [150, 150] }), 'heartrate');
      expect(formatScrubValue(blank, 150, true)).toBe(ABSENT);
      expect(chip.value).toBe(ABSENT);
    });
  });

  describe('the idle pace readout over a run with stops', () => {
    const stopped = streamsOf({ velocity_smooth: [3, 3, 0, 0] });
    const crawling = streamsOf({ velocity_smooth: [3, 3, 0.05, 0.05] });

    it.each([
      ['stopped', stopped],
      ['crawling', crawling],
    ])('reads the moving pace and speed when %s', (_name, streams) => {
      for (const isMetric of [true, false]) {
        expect(idleChip(CHART_CONFIGS, streams, 'pace', isMetric)?.value).toBe(
          isMetric ? '5:33' : '8:56'
        );
        expect(
          `${idleChip(CHART_CONFIGS, streams, 'speed', isMetric)?.value} ${isMetric ? 'km/h' : 'mph'}`
        ).toBe(formatSpeed(3, isMetric));
      }
    });

    it('is the pace of the mean speed, not the mean of the paces', () => {
      const streams = streamsOf({ velocity_smooth: [2, 4] });
      expect(idleChip(CHART_CONFIGS, streams, 'pace')?.value).toBe('5:33');
    });

    it('reads the moving grade adjusted pace', () => {
      const streams = streamsOf({ gap: [3, 3, 0, 0.05].map((v) => paceMinutesFromSample(v)) });
      expect(idleChip(CHART_CONFIGS, streams, 'gap')?.value).toBe('5:33');
    });

    it('reads a swim pace per 100 of the moving speed', () => {
      const swim = chartConfigsFor('Swim');
      const streams = streamsOf({ velocity_smooth: [1, 1, 0, 0.05] });
      expect(idleChip(swim, streams, 'pace', true)?.value).toBe('1:40');
      expect(idleChip(swim, streams, 'pace', false)?.value).toBe('1:31');
    });

    vaultIt('reads the absent mark for a pace with no moving sample', () => {
      const chip = idleChip(CHART_CONFIGS, streamsOf({ velocity_smooth: [0, 0.05] }), 'pace');
      expect(chip?.value).toBe(ABSENT);
    });

    it('draws the average line at the moving pace', () => {
      const pace = CHART_CONFIGS.pace.getStream?.(stopped) ?? [];
      expect(seriesAverage(CHART_CONFIGS.pace, pace)).toBeCloseTo(paceMinutesFromSpeed(3), 9);
      expect(seriesAverage(CHART_CONFIGS.heartrate, [140, NaN, 160])).toBe(150);
      expect(seriesAverage(CHART_CONFIGS.pace, [])).toBeNull();
    });

    it.each([
      ['stopped', stopped],
      ['crawling', crawling],
    ])('draws the average speed line over the moving samples when %s', (_name, streams) => {
      const speed = CHART_CONFIGS.speed.getStream?.(streams) ?? [];
      expect(seriesAverage(CHART_CONFIGS.speed, speed)).toBeCloseTo(3 * 3.6, 9);
    });

    it('leaves stops and crawls out of the pace axis', () => {
      const streams = streamsOf({
        distance: [0, 3, 6, 8.5, 8.6],
        velocity_smooth: [3, 3, 2.5, 0.05, 0],
      });
      const { seriesInfo } = buildChartData(
        streams,
        ['pace'],
        CHART_CONFIGS,
        true,
        'distance',
        300
      );
      expect(seriesInfo[0].domain[0]).toBeLessThanOrEqual(paceMinutesFromSpeed(3));
      expect(seriesInfo[0].domain[0]).toBeGreaterThan(paceMinutesFromSpeed(3) - 1);
      expect(seriesInfo[0].domain[1]).toBeGreaterThanOrEqual(paceMinutesFromSpeed(2.5));
      expect(seriesInfo[0].domain[1]).toBeLessThan(paceMinutesFromSpeed(2.5) + 1);
    });
  });

  describe('the idle readouts drop stops by the sport the activity was', () => {
    const chip = (type: Parameters<typeof chartConfigsFor>[0], id: ChartTypeId, v: number[]) =>
      idleChip(chartConfigsFor(type), streamsOf({ velocity_smooth: v }), id).value;

    it('leaves a ride standstill drift of 1.5 km/h out of the speed chip', () => {
      expect(chip('Ride', 'speed', [8, 8, 0.42, 0.42])).toBe('28.8');
    });

    it('leaves a run drift of 0.9 km/h out of the pace chip', () => {
      expect(chip('Run', 'pace', [3, 3, 0.25, 0.25])).toBe('5:33');
    });

    it('keeps a walk at 0.72 km/h, above walking stop speed', () => {
      expect(chip('Walk', 'speed', [1.2, 1.2, 0.2, 0.2])).toBe('2.5');
    });

    it('keeps an open-water swim at 3:20 per 100 m rather than reading a dash', () => {
      expect(chip('Swim', 'pace', [0.5, 0.5, 0, 0])).toBe('3:20');
    });

    vaultIt('gives each sport family its recorder default and every other sport the lowest', () => {
      expect(stoppedSpeedMs('Ride')).toBeCloseTo(2 / 3.6, 9);
      expect(stoppedSpeedMs('Run')).toBeCloseTo(1 / 3.6, 9);
      expect(stoppedSpeedMs('Walk')).toBeCloseTo(0.5 / 3.6, 9);
      for (const other of ['Swim', 'Kayaking', 'NotASport']) {
        expect(stoppedSpeedMs(other as never)).toBeCloseTo(0.5 / 3.6, 9);
      }
    });

    vaultIt('keeps the config identity stable per sport', () => {
      expect(chartConfigsFor('Ride')).toBe(chartConfigsFor('Ride'));
    });
  });
});
