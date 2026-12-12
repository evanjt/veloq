import {
  yAxisLayout,
  yLabelBoxHeight,
  calendarTicks,
  durationTicks,
  fittedAxis,
  niceScale,
} from '@/shared/charts/axisLabels';

describe('niceScale', () => {
  it('rounds the ends out to a step of 1, 2 or 5 times a power of ten', () => {
    expect(niceScale([0, 55.55], 3)).toEqual({ domain: [0, 60], ticks: [0, 20, 40, 60], step: 20 });
    expect(niceScale([212, 287], 2)).toEqual({
      domain: [200, 300],
      ticks: [200, 250, 300],
      step: 50,
    });
  });

  vaultIt('keeps an extent that already sits on its steps', () => {
    expect(niceScale([0, 100], 2).domain).toEqual([0, 100]);
  });

  it('prints fractional steps without floating point residue', () => {
    expect(niceScale([0, 0.7], 4).ticks).toEqual([0, 0.2, 0.4, 0.6, 0.8]);
  });

  it('opens a flat extent onto zero', () => {
    expect(niceScale([0, 0], 2).domain).toEqual([0, 1]);
    expect(niceScale([40, 40], 2).domain).toEqual([0, 40]);
    expect(niceScale([-40, -40], 2).domain).toEqual([-40, 0]);
  });

  it('spans zero for a domain that crosses it', () => {
    const { domain, ticks } = niceScale([-35, 30], 3);
    expect(domain[0]).toBeLessThanOrEqual(-35);
    expect(domain[1]).toBeGreaterThanOrEqual(30);
    expect(ticks).toContain(0);
  });

  it('falls back to the unit range when the extent is not finite', () => {
    expect(niceScale([Infinity, -Infinity], 2).domain).toEqual([0, 1]);
  });
});

describe('fittedAxis', () => {
  it('starts a zero baseline at zero and holds every value', () => {
    const axis = fittedAxis([10, 18, 27], { baseline: 'zero' });
    expect(axis.low).toBe(0);
    expect(axis.high).toBeGreaterThanOrEqual(27);
  });

  it.each([
    ['free', [10, 18, 27]],
    ['free', [72.3, 75.8, 79.3]],
    ['signed', [-12, 4, 30]],
    ['zero', [3, 8]],
  ] as const)('never cuts a value on a %s baseline', (baseline, values) => {
    const axis = fittedAxis(values, { baseline });
    expect(axis.low).toBeLessThanOrEqual(Math.min(...values));
    expect(axis.high).toBeGreaterThanOrEqual(Math.max(...values));
    expect(axis.ticks[0]).toBe(axis.low);
    expect(axis.ticks.at(-1)).toBe(axis.high);
  });

  vaultIt('draws a free line over at least 60 % of its domain', () => {
    const axis = fittedAxis([10, 18, 27], { baseline: 'free' });
    expect(17 / (axis.high - axis.low)).toBeGreaterThanOrEqual(0.6);
  });

  vaultIt('keeps zero inside a signed domain', () => {
    const axis = fittedAxis([4, 9, 30], { baseline: 'signed' });
    expect(axis.low).toBeLessThanOrEqual(0);
    expect(axis.ticks).toContain(0);
  });

  vaultIt('ticks a duration axis on whole minutes', () => {
    const axis = fittedAxis([1029, 1100, 1200], { baseline: 'free', unit: { kind: 'duration' } });
    expect(axis.ticks.every((tick) => tick % 60 === 0)).toBe(true);
    expect(axis.low).toBeLessThanOrEqual(1029);
    expect(axis.high).toBeGreaterThanOrEqual(1200);
  });

  vaultIt('steps a weight axis by 2.5 or 5', () => {
    const axis = fittedAxis([72.3, 75.8, 79.3], { baseline: 'free' });
    const step = (axis.ticks[1] as number) - (axis.ticks[0] as number);
    expect([2.5, 5]).toContain(step);
  });

  vaultIt('rounds in the displayed unit', () => {
    const axis = fittedAxis([5, 8], { baseline: 'zero', unit: { kind: 'linear', factor: 3.6 } });
    expect(axis.ticks.every((tick) => Number.isInteger(Math.round(tick * 3.6 * 1e6) / 1e6))).toBe(
      true
    );
  });

  vaultIt('gives an empty series a unit domain', () => {
    expect(fittedAxis([], { baseline: 'free' }).high).toBeGreaterThan(0);
  });
});

describe('durationTicks', () => {
  vaultIt('ticks on whole minutes over a quarter of an hour', () => {
    expect(durationTicks([1029, 1200], 4)).toEqual([1080, 1140, 1200]);
  });
});

describe('calendarTicks', () => {
  it('lands on month starts and prints the year once', () => {
    const ticks = calendarTicks(new Date(2026, 8, 7).getTime(), new Date(2026, 11, 3).getTime(), 5);
    expect(ticks.map((tick) => new Date(tick.value).getDate())).toEqual([1, 1, 1]);
    expect(ticks.map((tick) => new Date(tick.value).getMonth())).toEqual([9, 10, 11]);
    expect(ticks.map((tick) => tick.showYear)).toEqual([true, false, false]);
  });

  vaultIt('prints the year again where it changes', () => {
    const ticks = calendarTicks(
      new Date(2026, 10, 10).getTime(),
      new Date(2027, 1, 20).getTime(),
      5
    );
    expect(ticks.map((tick) => tick.showYear)).toEqual([true, true, false]);
  });

  vaultIt('uses week starts under about six weeks', () => {
    const ticks = calendarTicks(new Date(2026, 8, 7).getTime(), new Date(2026, 9, 1).getTime(), 5);
    expect(ticks.length).toBeGreaterThanOrEqual(3);
    expect(ticks.every((tick) => tick.unit === 'week' && new Date(tick.value).getDay() === 1)).toBe(
      true
    );
  });

  vaultIt('keeps within the tick limit on a span of years', () => {
    const ticks = calendarTicks(new Date(2020, 0, 5).getTime(), new Date(2026, 5, 5).getTime(), 5);
    expect(ticks.length).toBeLessThanOrEqual(5);
  });

  vaultIt('has no ticks for an empty or reversed span', () => {
    expect(calendarTicks(5, 5, 5)).toEqual([]);
    expect(calendarTicks(10, 5, 5)).toEqual([]);
  });
});

describe('yAxisLayout', () => {
  const padding = { top: 6, bottom: 12 };

  it('starts the plot at the inset edge and keeps every label inside the plot', () => {
    const layout = yAxisLayout({
      width: 300,
      height: 120,
      padding,
      values: [100, 50, 0],
      domain: [0, 100],
      labelHeight: 12,
    });
    expect(layout.plot.left).toBe(0);
    expect(layout.plot.right).toBe(300);
    expect(layout.labelTops).toHaveLength(3);
    for (const top of layout.labelTops) {
      expect(top).toBeGreaterThanOrEqual(0);
      expect(top + 12).toBeLessThanOrEqual(120);
    }
  });

  it('sits each label just above its gridline, and below the line when there is no room above', () => {
    const layout = yAxisLayout({
      width: 300,
      height: 120,
      padding,
      values: [100, 50, 0],
      domain: [0, 100],
      labelHeight: 12,
    });
    // Gridlines at 6, 57 and 108: the middle and bottom labels end on their line.
    expect(layout.labelTops[1]).toBe(45);
    expect(layout.labelTops[2]).toBe(96);
    // The top line is 6 px from the box's top, too near for a label above it.
    expect(layout.labelTops[0]).toBe(6);
  });
});

describe('yLabelBoxHeight', () => {
  it('keeps the base line height at the default text size', () => {
    expect(yLabelBoxHeight(16, 1)).toBe(16);
    expect(yLabelBoxHeight(16, 0.85)).toBe(16);
  });

  it('grows with the system text size up to the dense cap, so a scaled label is not cut off', () => {
    expect(yLabelBoxHeight(16, 1.15)).toBe(19);
    expect(yLabelBoxHeight(16, 1.3)).toBe(21);
    expect(yLabelBoxHeight(16, 2)).toBe(21);
  });
});
