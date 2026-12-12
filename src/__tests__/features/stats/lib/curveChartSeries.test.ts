import {
  paceChartSeries,
  powerChartSeries,
  paceCurveAxisLabels,
} from '@/features/stats/lib/curveChartSeries';

const perKm = (speed: number) => 1000 / speed;

const per100 = (speed: number) => 100 / speed;

const speedOf = (secsPerKm: number) => 1000 / secsPerKm;

const METRES_PER_MILE = 1609.344;

describe('curveChartSeries', () => {
  describe('paceChartSeries', () => {
    it('keeps the half marathon end of a flat run curve and spans it on both axes', () => {
      const distances = [400, 1000, 5000, 10000, 21000, 21097.5];
      const series = paceChartSeries(
        {
          distances,
          times: distances.map((d, i) => (i === 5 ? (d / 1000) * 630 : (d / 1000) * 600)),
          pace: [600, 600, 600, 600, 600, 630].map(speedOf),
        },
        perKm
      )!;
      expect(series.points.map((p) => p.distance)).toEqual(distances);
      const last = series.points[5];
      expect(last.pace).toBeCloseTo(630);
      expect(series.xDomain[1]).toBeCloseTo(Math.log10(21097.5));
      expect(series.yDomain[0]).toBeGreaterThanOrEqual(630);
    });

    vaultIt('keeps the 1500 m swim best and closely spaced points', () => {
      const series = paceChartSeries(
        {
          distances: [100, 400, 1450, 1500],
          times: [200, 840, 3480, 3750],
          pace: [200, 210, 240, 250].map((p) => 100 / p),
        },
        per100
      )!;
      expect(series.points.map((p) => p.distance)).toEqual([100, 400, 1450, 1500]);
      expect(series.points[3].time).toBe(3750);
      expect(series.xDomain[1]).toBeCloseTo(Math.log10(1500));
      expect(series.yDomain[0]).toBeGreaterThanOrEqual(250);
    });

    vaultIt('keeps samples closer together than any thinning gap, in distance order', () => {
      const distances = [60, 20, 40, 5000, 5050];
      const series = paceChartSeries(
        { distances, times: distances.map((d) => d / 3), pace: distances.map(() => 3) },
        perKm
      )!;
      expect(series.points.map((p) => p.distance)).toEqual([20, 40, 60, 5000, 5050]);
    });

    vaultIt('is null with no usable sample', () => {
      expect(paceChartSeries({ distances: [], times: [], pace: [] }, perKm)).toBeNull();
      expect(paceChartSeries(null, perKm)).toBeNull();
    });
  });

  describe('powerChartSeries', () => {
    vaultIt('keeps all 100 stored durations', () => {
      const secs = Array.from({ length: 100 }, (_, i) => i + 1);
      const watts = secs.map((s) => 1000 - s);
      const series = powerChartSeries(secs, watts)!;
      expect(series.points).toHaveLength(100);
      expect(series.points[99]).toEqual({ secs: 100, watts: 900 });
    });

    it('drops only non-positive values and sorts by duration', () => {
      const series = powerChartSeries([300, 5, 60, 0], [250, 900, 0, 100])!;
      expect(series.points).toEqual([
        { secs: 5, watts: 900 },
        { secs: 300, watts: 250 },
      ]);
      expect(series.yDomain[0]).toBeLessThanOrEqual(250);
      expect(series.yDomain[1]).toBeGreaterThanOrEqual(900);
    });

    vaultIt('is null when nothing is plottable', () => {
      expect(powerChartSeries([], [])).toBeNull();
      expect(powerChartSeries(null, [1])).toBeNull();
    });
  });
});

/**
 * Scenario: an imperial runner reads the pace curve. The values beside it are
 * in miles, and the distance axis under it read '400m', '1km' and '5km'
 * whatever the unit setting.
 *
 * Expected behaviour: the axis marks are built from the unit setting, so an
 * imperial athlete reads miles at the quarter, the mile, 5k, 10k and the half,
 * each mark sitting on the distance it names.
 */

describe('the pace curve distance axis', () => {
  it('reads miles for an imperial athlete', () => {
    const labels = paceCurveAxisLabels(false);

    expect(labels.map((l) => l.label)).toEqual(['0.25 mi', '1 mi', '3.1 mi', '6.2 mi', '13.1 mi']);
    expect(labels[0]!.value).toBeCloseTo(Math.log10(METRES_PER_MILE / 4), 6);
    expect(labels[1]!.value).toBeCloseTo(Math.log10(METRES_PER_MILE), 6);
    expect(labels[2]!.value).toBeCloseTo(Math.log10(5000), 6);
  });

  it('reads metres and kilometres for a metric athlete', () => {
    const labels = paceCurveAxisLabels(true);

    expect(labels.map((l) => l.label)).toEqual(['400 m', '1 km', '5 km', '10 km', '21.1 km']);
    expect(labels.map((l) => 10 ** l.value)).toEqual([
      expect.closeTo(400, 6),
      expect.closeTo(1000, 6),
      expect.closeTo(5000, 6),
      expect.closeTo(10000, 6),
      expect.closeTo(21097.5, 6),
    ]);
  });

  vaultIt('hands the chart the same array on every call, so label placement is not redone', () => {
    expect(paceCurveAxisLabels(false)).toBe(paceCurveAxisLabels(false));
    expect(paceCurveAxisLabels(true)).toBe(paceCurveAxisLabels(true));
  });
});
