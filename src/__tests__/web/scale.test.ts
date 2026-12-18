import {
  TEXT_PX,
  chartMargins,
  plotBox,
  xAxisTicks,
  brushDomain,
  categoryTicks,
  drawingHeight,
  laneHeight,
  plotHeight,
  DURATION_TICKS,
  curveDuration,
  durationAxisFormat,
  durationTicks,
  estimateWidth,
  fitText,
  histogramBins,
  indexAtPointer,
  indexRange,
  linearX,
  logTicks,
  nearestIndex,
  placeLabels,
  LANE_TITLE_RISE,
  stackLayout,
  timeTicks,
  valueAxis,
  visibleIndexes,
  xOfIndex,
  chartKey,
  zoomIn,
  zoomOut,
  type KeyState,
} from '../../../web/connect/charts/scale';
import { canvasMeasure } from '../../../web/connect/charts/useSize';

const DIGIT_WIDTHS: Record<string, number> = { '1': 4, '0': 7, '2': 7, '5': 7, '6': 7, '9': 7 };

function fakeCanvas(accepts: (font: string) => boolean) {
  let font = '10px sans-serif';
  return {
    get font() {
      return font;
    },
    set font(value: string) {
      if (accepts(value)) font = value;
    },
    measureText: (text: string) => ({
      width: [...text].reduce((sum, c) => sum + (c === '-' ? 4 : (DIGIT_WIDTHS[c] ?? 7)), 0),
    }),
  };
}

const DAY = 86_400_000;

const WIDTHS = [320, 1600];

const overlaps = (placed: { left: number; width: number }[], gap = 0) =>
  placed.some((a, i) =>
    placed
      .slice(i + 1)
      .some((b) => a.left < b.left + b.width + gap && b.left < a.left + a.width + gap)
  );

const at = (n: number): KeyState => ({ at: n, anchor: null });

const press = (
  state: KeyState,
  key: string,
  options: { shift?: boolean; pick?: boolean; count?: number } = {}
) => chartKey(state, key, options.shift ?? false, options.count ?? 20, options.pick ?? false);

/**
 * Scenario: the chart kit measures tick labels with a canvas, which has
 * proportional digits, while the svg draws tabular ones; and a font family the
 * canvas cannot parse leaves it on its 10 px default.
 *
 * Expected behaviour: a digit is measured at the widest digit's width, a
 * family the canvas rejects gives no measure so the caller falls back to the
 * estimate, and a time axis laid out with that measure has no two labels
 * meeting and none past the drawing.
 */

describe('the canvas measure', () => {
  it('measures every digit at the widest digit, as tabular figures are drawn', () => {
    const measure = canvasMeasure(
      fakeCanvas(() => true),
      'Inter, sans-serif'
    );
    expect(measure?.('1111')).toBe(28);
    expect(measure?.('2025-11-09')).toBe(8 * 7 + 2 * 4);
  });

  it('gives none when the canvas keeps its default font', () => {
    expect(
      canvasMeasure(
        fakeCanvas(() => false),
        'not a family'
      )
    ).toBeNull();
  });

  it('leaves a gap between date labels and keeps the last one inside the drawing at 1280 px', () => {
    const measure = canvasMeasure(
      fakeCanvas(() => true),
      'Inter'
    )!;
    const width = 1280;
    const box = plotBox(width, 200, chartMargins({ yLabels: ['100'], measure }));
    const ticks = xAxisTicks({
      kind: 'time',
      domain: [Date.UTC(2025, 10, 9), Date.UTC(2026, 10, 9)],
      box,
      measure,
      width,
      locale: 'sv-SE',
    });
    expect(ticks.length).toBeGreaterThan(1);
    ticks.forEach((t, i) => {
      const next = ticks[i + 1];
      if (next) expect(t.left + t.width).toBeLessThan(next.left);
      expect(t.left + t.width).toBeLessThanOrEqual(width);
    });
    expect(TEXT_PX).toBe(12);
  });
});

describe('connectChartScale', () => {
  /**
   * Scenario: the connect page's chart kit sizes its plot from the width it is
   * given, lays its tick labels out so none overlaps or leaves the drawing, puts
   * dates at their real time, stacks lanes on one x domain and reports a brushed
   * range as sample indexes.
   *
   * Expected behaviour: margins follow the widest measured label; at 320 and
   * 1600 px no two tick labels overlap and every one sits inside the drawing; a
   * date axis spaces points by days and ticks on calendar boundaries; every lane
   * of a stack has the same left, right and x position for a sample; a brush
   * names the samples inside it, and a click names none.
   */

  describe('margins from measured labels', () => {
    it('make room for the widest value label and no more', () => {
      const narrow = chartMargins({ yLabels: ['0', '5'], measure: estimateWidth });
      const wide = chartMargins({ yLabels: ['0', '1,250,000'], measure: estimateWidth });
      expect(wide.left).toBeGreaterThan(narrow.left);
      expect(wide.left).toBeGreaterThanOrEqual(estimateWidth('1,250,000'));
    });

    it('take a row for the x title and a row for the y title only when they are set', () => {
      const bare = chartMargins({ yLabels: ['1'], measure: estimateWidth });
      const titled = chartMargins({
        yLabels: ['1'],
        measure: estimateWidth,
        xTitle: true,
        yTitle: true,
      });
      expect(titled.bottom - bare.bottom).toBeGreaterThanOrEqual(TEXT_PX);
      expect(titled.top - bare.top).toBeGreaterThanOrEqual(TEXT_PX);
    });

    it('give a plot box whose edges are inside the drawing', () => {
      const box = plotBox(320, 200, chartMargins({ yLabels: ['10,000'], measure: estimateWidth }));
      expect(box.left).toBeGreaterThan(0);
      expect(box.right).toBeLessThan(320);
      expect(box.top).toBeLessThan(box.bottom);
    });
  });

  describe('text that must fit', () => {
    it('is cut with an ellipsis to the room it has and left alone when it fits', () => {
      expect(fitText('Power (W)', 500, estimateWidth)).toBe('Power (W)');
      const cut = fitText('Grade-adjusted pace (min/km)', 80, estimateWidth);
      expect(cut.endsWith('…')).toBe(true);
      expect(estimateWidth(cut)).toBeLessThanOrEqual(80);
    });
  });

  describe('tick labels', () => {
    it('never overlap and stay inside the drawing at 320 and 1600 px (distance axis)', () => {
      for (const width of WIDTHS) {
        const box = plotBox(
          width,
          200,
          chartMargins({ yLabels: ['1,000'], measure: estimateWidth })
        );
        const ticks = xAxisTicks({
          kind: 'number',
          domain: [0, 42_195],
          box,
          format: (m) => `${(m / 1000).toFixed(1)} km`,
          measure: estimateWidth,
        });
        expect(ticks.length).toBeGreaterThan(1);
        expect(overlaps(ticks, 4)).toBe(false);
        for (const t of ticks) {
          expect(t.left).toBeGreaterThanOrEqual(0);
          expect(t.left + t.width).toBeLessThanOrEqual(width);
        }
      }
    });

    it('never overlap and stay inside the drawing at 320 and 1600 px (date axis)', () => {
      const domain: [number, number] = [Date.UTC(2024, 0, 3), Date.UTC(2026, 10, 14)];
      for (const width of WIDTHS) {
        const box = plotBox(width, 200, chartMargins({ yLabels: ['100'], measure: estimateWidth }));
        const ticks = xAxisTicks({
          kind: 'time',
          domain,
          box,
          format: String,
          measure: estimateWidth,
        });
        expect(ticks.length).toBeGreaterThan(0);
        expect(overlaps(ticks, 4)).toBe(false);
        for (const t of ticks) {
          expect(t.left).toBeGreaterThanOrEqual(0);
          expect(t.left + t.width).toBeLessThanOrEqual(width);
        }
      }
    });

    it('keep a label inside the box by shifting it, even one whose centre is on an edge', () => {
      const placed = placeLabels([0, 100], [30, 30], 0, 100, 4);
      expect(placed.map((p) => p.left)).toEqual([0, 70]);
    });

    it('thin out when they would collide and keep the first', () => {
      const placed = placeLabels([10, 20, 30, 40], [30, 30, 30, 30], 0, 200, 4);
      expect(placed.length).toBeLessThan(4);
      expect(placed[0]?.index).toBe(0);
      expect(overlaps(placed, 4)).toBe(false);
    });
  });

  describe('a date axis', () => {
    const jan1 = Date.UTC(2026, 0, 1);
    const feb1 = Date.UTC(2026, 1, 1);
    const mar1 = Date.UTC(2026, 2, 1);

    it('spaces points by the days between them, not by their order', () => {
      const x = linearX([jan1, mar1], 0, 590);
      // 31 days of 59 put February's first at 31/59 of the way, however many points lie between.
      expect(x.position(feb1)).toBeCloseTo((31 / 59) * 590);
      expect(x.position(jan1 + DAY) - x.position(jan1)).toBeCloseTo(10);
    });

    it('ticks on month starts for a span of some months', () => {
      const ticks = timeTicks([jan1, Date.UTC(2026, 6, 1)], 8, 'en-GB');
      expect(ticks.length).toBeGreaterThan(1);
      for (const tick of ticks) expect(new Date(tick.value).getUTCDate()).toBe(1);
      const gaps = ticks.slice(1).map((t, i) => t.value - (ticks[i]?.value ?? 0));
      expect(new Set(gaps).size).toBeGreaterThan(1); // calendar months are not equal in length
    });

    it('ticks on year starts for a span of years and on days for a span of days', () => {
      for (const tick of timeTicks([jan1, Date.UTC(2031, 0, 1)], 8, 'en-GB')) {
        expect(new Date(tick.value).getUTCMonth()).toBe(0);
      }
      const days = timeTicks([jan1, jan1 + 6 * DAY], 8, 'en-GB');
      for (const tick of days) expect((tick.value - jan1) % DAY).toBe(0);
    });
  });

  describe('category positions', () => {
    const box = plotBox(640, 240, { left: 48, right: 12, top: 10, bottom: 28 });

    it('puts the first and last line category on the plot edges', () => {
      expect(xOfIndex(0, 10, false, box)).toBe(box.left);
      expect(xOfIndex(9, 10, false, box)).toBe(box.right);
    });

    it('centres each banded category in an equal slot and names it from the same place', () => {
      for (const count of [1, 2, 10]) {
        for (let i = 0; i < count; i++) {
          for (const band of [false, true]) {
            expect(indexAtPointer(xOfIndex(i, count, band, box), count, band, box)).toBe(i);
          }
        }
      }
    });

    it('clamps a pointer past either edge and answers -1 for no categories', () => {
      expect(indexAtPointer(0, 10, false, box)).toBe(0);
      expect(indexAtPointer(10_000, 10, false, box)).toBe(9);
      expect(indexAtPointer(100, 0, false, box)).toBe(-1);
    });
  });

  describe('a stack of lanes', () => {
    it('shares one left, right and x position for a sample in every lane', () => {
      const margins = chartMargins({ yLabels: ['1,000'], measure: estimateWidth });
      const stack = stackLayout({ width: 700, lanes: 4, laneHeight: 90, margins });
      expect(stack.lanes).toHaveLength(4);
      const [first, ...rest] = stack.lanes;
      for (const lane of rest) {
        expect(lane.box.left).toBe(first?.box.left);
        expect(lane.box.right).toBe(first?.box.right);
      }
      const x = linearX([0, 3600], stack.lanes[0]!.box.left, stack.lanes[0]!.box.right);
      for (const lane of stack.lanes) {
        expect(linearX([0, 3600], lane.box.left, lane.box.right).position(1800)).toBe(
          x.position(1800)
        );
      }
    });

    it('stacks the lanes top to bottom without overlap and leaves room under the last for the axis', () => {
      const margins = chartMargins({ yLabels: ['1'], measure: estimateWidth });
      const stack = stackLayout({ width: 500, lanes: 3, laneHeight: 80, margins });
      for (let i = 1; i < stack.lanes.length; i++) {
        expect(stack.lanes[i]!.box.top).toBeGreaterThanOrEqual(stack.lanes[i - 1]!.box.bottom);
      }
      const last = stack.lanes[2]!;
      expect(stack.height).toBeGreaterThanOrEqual(last.box.bottom + TEXT_PX);
    });
  });

  describe('lane spacing', () => {
    // A tick label hangs about 9 px beyond its tick; a title is one text line tall above its plot.
    const HANG = 9;
    const TITLE_TOP = LANE_TITLE_RISE + 13;

    it("keeps one lane's lowest tick label and the next lane's highest tick label apart", () => {
      const margins = chartMargins({ yLabels: ['300'], measure: estimateWidth });
      const stack = stackLayout({ width: 700, lanes: 4, laneHeight: 90, margins });
      for (let i = 1; i < stack.lanes.length; i++) {
        const lowest = stack.lanes[i - 1]!.box.bottom + HANG;
        const highest = stack.lanes[i]!.box.top - HANG;
        expect(highest - lowest).toBeGreaterThanOrEqual(6);
      }
    });

    it('keeps a title strip above every plot clear of the plot above and of the drawing top', () => {
      const margins = chartMargins({ yLabels: ['300'], measure: estimateWidth });
      const stack = stackLayout({ width: 700, lanes: 3, laneHeight: 90, margins });
      expect(stack.lanes[0]!.box.top).toBeGreaterThanOrEqual(TITLE_TOP);
      for (let i = 1; i < stack.lanes.length; i++) {
        expect(stack.lanes[i]!.box.top - TITLE_TOP).toBeGreaterThanOrEqual(
          stack.lanes[i - 1]!.box.bottom
        );
      }
    });
  });

  describe('brushing', () => {
    const x = linearX([0, 1000], 50, 450);
    const xs = Array.from({ length: 11 }, (_, i) => i * 100);

    it('turns a drag into a domain and the samples inside it into an index range', () => {
      const domain = brushDomain(130, 250, x)!;
      expect(domain[0]).toBeCloseTo(200);
      expect(domain[1]).toBeCloseTo(500);
      expect(indexRange(xs, domain[0], domain[1])).toEqual({ from: 2, to: 5 });
    });

    it('reads a drag to the left as the same range', () => {
      expect(brushDomain(250, 130, x)).toEqual(brushDomain(130, 250, x));
    });

    it('clamps a drag past the plot to its edges', () => {
      expect(brushDomain(0, 9999, x)).toEqual([0, 1000]);
    });

    it('names nothing for a click, and no samples for a range between two samples', () => {
      expect(brushDomain(100, 102, x)).toBeNull();
      expect(indexRange(xs, 110, 190)).toBeNull();
    });

    it('keeps a sample that sits exactly on an edge of the range', () => {
      expect(indexRange(xs, 100, 100)).toEqual({ from: 1, to: 1 });
    });

    it('thins a long range evenly to a limit, keeping the ends', () => {
      const long = Array.from({ length: 10_000 }, (_, i) => i);
      const picked = visibleIndexes(long, 2_000, 4_000, 300);
      expect(picked.length).toBeLessThanOrEqual(301);
      expect(picked[0]).toBe(2_000);
      expect(picked[picked.length - 1]).toBe(4_000);
      expect(visibleIndexes(long, 5, 9, 300)).toEqual([5, 6, 7, 8, 9]);
    });
  });

  describe('nearest sample', () => {
    it('names the sample whose value is nearest, over unequal gaps', () => {
      const xs = [0, 10, 11, 500];
      expect(nearestIndex(xs, 4)).toBe(0);
      expect(nearestIndex(xs, 6)).toBe(1);
      expect(nearestIndex(xs, 200)).toBe(2);
      expect(nearestIndex(xs, 9999)).toBe(3);
      expect(nearestIndex([], 3)).toBe(-1);
    });
  });

  describe('histogram bins', () => {
    it('count every value once, in bins of equal width over the extent', () => {
      const bins = histogramBins([1, 2, 2, 3, 9, 10], 3);
      expect(bins.reduce((n, b) => n + b.count, 0)).toBe(6);
      expect(bins[0]!.low).toBeLessThanOrEqual(1);
      expect(bins[bins.length - 1]!.high).toBeGreaterThanOrEqual(10);
      const widths = new Set(bins.map((b) => Math.round((b.high - b.low) * 1e6)));
      expect(widths.size).toBe(1);
    });

    it('puts a value on a bin edge in the upper bin, except the last value', () => {
      const bins = histogramBins([0, 5, 10], 2);
      expect(bins.map((b) => b.count)).toEqual([1, 2]);
    });

    it('ignores gaps and answers no bins for no values', () => {
      expect(histogramBins([NaN, Infinity], 4)).toEqual([]);
      expect(histogramBins([], 4)).toEqual([]);
    });
  });

  describe('a curve axis', () => {
    it('ticks a duration axis on round times from one second to the longest', () => {
      const ticks = logTicks([1, 7_200]);
      expect(ticks).toEqual(expect.arrayContaining([1, 60, 300, 3_600]));
      expect(ticks.every((t) => t >= 1 && t <= 7_200)).toBe(true);
    });
  });

  describe('category tick labels', () => {
    it.each(WIDTHS)('never overlap and stay inside a drawing %i px wide', (width) => {
      const dates = Array.from(
        { length: 90 },
        (_, i) => `2026-01-${String((i % 28) + 1).padStart(2, '0')}`
      );
      const box = plotBox(width, 200, chartMargins({ yLabels: ['1,000'], measure: estimateWidth }));
      const centres = dates.map((_, i) => xOfIndex(i, dates.length, true, box));
      const placed = categoryTicks(dates, centres, width, estimateWidth);
      expect(placed.length).toBeGreaterThan(1);
      expect(overlaps(placed, 4)).toBe(false);
      for (const t of placed) {
        expect(t.left).toBeGreaterThanOrEqual(0);
        expect(t.left + t.width).toBeLessThanOrEqual(width);
      }
    });
  });

  describe('a ride-time axis', () => {
    it('ticks on whole minutes or hours rather than on round seconds', () => {
      for (const tick of durationTicks([0, 5_400], 6)) expect(tick % 60).toBe(0);
      expect(durationTicks([0, 5_400], 6).length).toBeLessThanOrEqual(6);
    });

    it.each(WIDTHS)('lays out labels that fit a drawing %i px wide', (width) => {
      const box = plotBox(width, 200, chartMargins({ yLabels: ['100'], measure: estimateWidth }));
      const ticks = xAxisTicks({
        kind: 'duration',
        domain: [0, 12_600],
        box,
        format: (s) =>
          `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`,
        measure: estimateWidth,
        width,
      });
      expect(ticks.length).toBeGreaterThan(1);
      expect(overlaps(ticks, 4)).toBe(false);
      for (const t of ticks) expect(t.left + t.width).toBeLessThanOrEqual(width);
    });
  });

  describe('plot heights derived from width', () => {
    const plotWidths = [800, 1400, 2400, 2560];

    it('keeps a single chart no flatter than 6:1 and within 240 to 320 px while the ratio allows', () => {
      for (const width of plotWidths) {
        const h = plotHeight(width);
        expect(width / h).toBeLessThanOrEqual(6);
        expect(h).toBeGreaterThanOrEqual(240);
        if (width <= 1920) expect(h).toBeLessThanOrEqual(320);
      }
    });

    it('keeps a lane no flatter than 10:1 and within 72 to 140 px while the ratio allows', () => {
      for (const width of plotWidths) {
        const h = laneHeight(width);
        expect(width / h).toBeLessThanOrEqual(10);
        expect(h).toBeGreaterThanOrEqual(72);
        if (width <= 1400) expect(h).toBeLessThanOrEqual(140);
      }
    });

    it('floors both at their minimum on a narrow card', () => {
      expect(plotHeight(200)).toBe(240);
      expect(laneHeight(200)).toBe(72);
    });

    it('adds the margins to a derived plot and takes an explicit height as the drawing height', () => {
      const margins = { left: 40, right: 12, top: 8, bottom: 22 };
      const derived = drawingHeight(1400, margins);
      expect(derived).toBe(plotHeight(1400 - 52) + 30);
      expect(drawingHeight(1400, margins, 180)).toBe(180);
    });
  });

  describe('value axis in the unit the reader sees', () => {
    it('ticks a speed in whole multiples of 5 km/h, not steps of 1 m/s', () => {
      const axis = valueAxis([7, 11], false, 4, { kind: 'linear', factor: 3.6 });
      expect(axis.ticks.length).toBeGreaterThan(2);
      for (const tick of axis.ticks) expect(Math.round(tick * 3.6 * 1e6) % 5_000_000).toBe(0);
      expect(axis.low).toBeLessThanOrEqual(7);
      expect(axis.high).toBeGreaterThanOrEqual(11);
    });

    it('ticks a duration on whole or half hours over 0 to 20000 s', () => {
      const axis = valueAxis([0, 20_000], false, 4, { kind: 'duration' });
      expect(axis.ticks.length).toBeGreaterThan(2);
      for (const tick of axis.ticks) expect(tick % 1800).toBe(0);
      expect(axis.high).toBeGreaterThanOrEqual(20_000);
    });

    it('writes every tick of one duration axis in the same form', () => {
      const hours = durationAxisFormat([0, 3600, 7200, 10_800]);
      const forms = [0, 3600, 7200, 10_800].map((t) => hours(t).replace(/\d+/g, 'n'));
      expect(new Set(forms).size).toBe(1);
      const minutes = durationAxisFormat([0, 300, 600]);
      expect([0, 300, 600].map(minutes)).toEqual(['0:00', '5:00', '10:00']);
    });

    it('carries a sign on a signed duration axis', () => {
      const write = durationAxisFormat([-3600, 0, 3600], true);
      expect(write(3600)).toBe('+1:00');
      expect(write(-3600)).toBe('−1:00');
      expect(write(0)).toBe('0:00');
    });

    it('writes a curve duration in the unit that suits its size', () => {
      const ticks = [1, 5, 15, 30, 60, 120, 300, 1200, 1800, 3600, 7200, 36_000];
      expect(ticks.map(curveDuration)).toEqual([
        '1 s',
        '5 s',
        '15 s',
        '30 s',
        '1 min',
        '2 min',
        '5 min',
        '20 min',
        '30 min',
        '1 h',
        '2 h',
        '10 h',
      ]);
      expect(curveDuration(90)).toBe('1 min 30 s');
      expect(curveDuration(3900)).toBe('1 h 5 min');
      expect(curveDuration(59.6)).toBe('1 min');
    });

    it('gives every curve tick its own label', () => {
      const labels = DURATION_TICKS.map(curveDuration);
      expect(new Set(labels).size).toBe(DURATION_TICKS.length);
      expect(labels.every((label) => !label.startsWith('0'))).toBe(true);
    });
  });
});

describe('chartKeys', () => {
  /**
   * Scenario: a chart is driven from the keyboard alone.
   *
   * Expected behaviour: + shows the middle half of the domain and - one step wider,
   * Shift with an arrow grows a range from the cursor, Enter
   * zooms to the range or picks the sample under the cursor, 0 or Backspace
   * resets, Home, End, PageUp and PageDown move the cursor inside the samples,
   * Escape clears the range and then the cursor, and a chart with no samples
   * handles nothing.
   */

  describe('chartKey', () => {
    it('grows a range from the cursor with Shift+ArrowRight and zooms on Enter', () => {
      const one = press(at(3), 'ArrowRight', { shift: true });
      const two = press(one.state, 'ArrowRight', { shift: true });
      expect(two.state.at).toBe(5);
      expect(two.range).toEqual({ from: 3, to: 5 });
      expect(press(two.state, 'Enter').effect).toEqual({ zoom: { from: 3, to: 5 } });
    });

    it('shrinks and flips the range when Shift+ArrowLeft passes the anchor', () => {
      let state = at(5);
      state = press(state, 'ArrowLeft', { shift: true }).state;
      state = press(state, 'ArrowLeft', { shift: true }).state;
      expect(press(state, 'ArrowLeft', { shift: true }).range).toEqual({ from: 2, to: 5 });
      const back = press(press(at(5), 'ArrowRight', { shift: true }).state, 'ArrowLeft', {
        shift: true,
      });
      const past = press(press(back.state, 'ArrowLeft', { shift: true }).state, 'ArrowLeft', {
        shift: true,
      });
      expect(past.range).toEqual({ from: 3, to: 5 });
    });

    vaultIt('a plain arrow drops the range', () => {
      const grown = press(at(3), 'ArrowRight', { shift: true });
      const moved = press(grown.state, 'ArrowRight');
      expect(moved.range).toBeNull();
      expect(moved.state.at).toBe(5);
    });

    vaultIt('resets on 0 and Backspace', () => {
      expect(press(at(3), '0').effect).toBe('reset');
      expect(press(at(3), 'Backspace').effect).toBe('reset');
    });

    it('steps the zoom on + and -, with or without a cursor', () => {
      expect(press(at(3), '+')).toMatchObject({ effect: 'zoomIn', handled: true });
      expect(press(at(3), '-')).toMatchObject({ effect: 'zoomOut', handled: true });
      const idle = { at: null, anchor: null };
      expect(press(idle, '+').effect).toBe('zoomIn');
      expect(press(idle, '-').effect).toBe('zoomOut');
      expect(press(at(3), '+').state).toEqual(at(3));
    });

    it('Enter picks the cursor index on a chart with picking and no range', () => {
      expect(press(at(7), 'Enter', { pick: true }).effect).toEqual({ pick: 7 });
      expect(press(at(7), 'Enter').effect).toBeNull();
      expect(press({ at: null, anchor: null }, 'Enter', { pick: true }).effect).toBeNull();
    });

    vaultIt('Home and End clamp to the ends', () => {
      expect(press(at(7), 'Home').state.at).toBe(0);
      expect(press(at(7), 'End').state.at).toBe(19);
    });

    vaultIt('PageUp and PageDown step by a tenth of the samples inside the ends', () => {
      expect(press(at(7), 'PageDown').state.at).toBe(9);
      expect(press(at(7), 'PageUp').state.at).toBe(5);
      expect(press(at(19), 'PageDown').state.at).toBe(19);
      expect(press(at(0), 'PageUp').state.at).toBe(0);
      expect(press(at(1), 'PageDown', { count: 5 }).state.at).toBe(2);
    });

    vaultIt('Escape clears the range, then the cursor', () => {
      const grown = press(at(3), 'ArrowRight', { shift: true });
      const first = press(grown.state, 'Escape');
      expect(first.range).toBeNull();
      expect(first.state.at).toBe(4);
      expect(press(first.state, 'Escape').state.at).toBeNull();
    });

    vaultIt('an arrow with no cursor starts at the near end', () => {
      expect(press({ at: null, anchor: null }, 'ArrowRight').state.at).toBe(0);
      expect(press({ at: null, anchor: null }, 'ArrowLeft').state.at).toBe(19);
    });

    vaultIt('handles nothing on an empty chart', () => {
      for (const key of ['ArrowRight', 'Home', 'End', 'PageUp', 'Enter', 'Escape', '+', '-'])
        expect(press({ at: null, anchor: null }, key, { count: 0, pick: true }).handled).toBe(
          false
        );
    });

    vaultIt('a single sample stays put and a one-sample range zooms nothing', () => {
      const one = press({ at: null, anchor: null }, 'ArrowRight', { count: 1 });
      expect(one.state.at).toBe(0);
      const grown = press(one.state, 'ArrowRight', { shift: true, count: 1 });
      expect(grown.state.at).toBe(0);
      expect(press(grown.state, 'Enter', { count: 1 }).effect).toBeNull();
    });

    vaultIt('leaves unrelated keys alone', () => {
      expect(press(at(3), 'a').handled).toBe(false);
    });
  });

  describe('zoomIn and zoomOut', () => {
    it('halves the domain about its middle and doubles it back, clamped to the full range', () => {
      expect(zoomIn([0, 100])).toEqual([25, 75]);
      expect(zoomOut([25, 75], [0, 100])).toBeNull();
      expect(zoomOut([40, 60], [0, 100])).toEqual([30, 70]);
      expect(zoomOut([0, 20], [0, 100])).toEqual([0, 40]);
      expect(zoomIn([5, 5])).toEqual([5, 5]);
    });

    it('steps out of a zoom taken from the full range back to the full range, in log space too', () => {
      const full: [number, number] = [Math.log(1), Math.log(3600)];
      expect(zoomOut(zoomIn(full), full)).toBeNull();
    });

    vaultIt('keeps a zoom that is not yet the full range', () => {
      expect(zoomOut([0, 40], [0, 100])).toEqual([0, 80]);
    });
  });
});
