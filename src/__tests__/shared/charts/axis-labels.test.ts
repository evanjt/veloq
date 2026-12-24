import {
  yAxisLayout,
  yLabelBoxHeight,
  calendarTicks,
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

  it('widens a range closer than minSpan, holding both values', () => {
    const values = [61.4, 62.9];
    const axis = fittedAxis(values, { baseline: 'free', minSpan: 10 });
    expect(axis.high - axis.low).toBeGreaterThanOrEqual(10);
    expect(axis.low).toBeLessThanOrEqual(61.4);
    expect(axis.high).toBeGreaterThanOrEqual(62.9);
    expect(fittedAxis(values, { baseline: 'free' }).high).toBeLessThan(axis.high);
  });

  it('widens upward and never below zero', () => {
    const axis = fittedAxis([1, 2], { baseline: 'free', minSpan: 10 });
    expect(axis.low).toBeGreaterThanOrEqual(0);
    expect(axis.high - axis.low).toBeGreaterThanOrEqual(10);
  });

  it('holds a quantity that cannot go below zero at zero when its low is near zero', () => {
    const options = { baseline: 'free', minSpan: 10, intervals: 3 } as const;
    expect(fittedAxis([5, 80], options).low).toBeLessThan(0);
    for (const values of [
      [5, 80],
      [2, 60],
      [0, 40],
      [8, 60],
    ]) {
      const axis = fittedAxis(values, { ...options, floor: 0 });
      expect(axis.low).toBeGreaterThanOrEqual(0);
      expect(axis.low).toBeLessThanOrEqual(Math.min(...values));
      expect(axis.high).toBeGreaterThanOrEqual(Math.max(...values));
    }
  });

  it('lets a floor stand aside for data below it', () => {
    expect(fittedAxis([-20, 30], { baseline: 'free', floor: 0 }).low).toBeLessThanOrEqual(-20);
  });
});

describe('calendarTicks', () => {
  it('lands on month starts and prints the year once', () => {
    const ticks = calendarTicks(new Date(2026, 8, 7).getTime(), new Date(2026, 11, 3).getTime(), 5);
    expect(ticks.map((tick) => new Date(tick.value).getDate())).toEqual([1, 1, 1]);
    expect(ticks.map((tick) => new Date(tick.value).getMonth())).toEqual([9, 10, 11]);
    expect(ticks.map((tick) => tick.showYear)).toEqual([true, false, false]);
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

  it('keeps two labels that would overlap apart, the lower moving down and the upper into the room above', () => {
    // A lane with a caption line above it, at the dense text size: the two lines sit 18 apart,
    // and a 21 label above each would overlap by 3.
    for (const labelHeight of [16, 21]) {
      const layout = yAxisLayout({
        width: 300,
        height: 43,
        padding: { top: 23, bottom: 2 },
        values: [65, 15],
        domain: [15, 65],
        labelHeight,
      });
      const [high, low] = layout.labelTops as [number, number];
      expect(high).toBeGreaterThanOrEqual(0);
      expect(low + labelHeight).toBeLessThanOrEqual(43);
      expect(low - high).toBeGreaterThanOrEqual(labelHeight);
    }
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
