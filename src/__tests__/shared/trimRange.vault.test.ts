/**
 * Scenario: a trim bound is stepped by a button, a screen reader action or a drag.
 * Expected behaviour: the bound moves by the step, stops at the minimum gap from the
 * other bound, never leaves 0 to maxIndex, and never moves against the step when the
 * range it was handed is already tighter than the gap.
 */
import {
  RANGE_BAR_STEPS,
  rangeMinGapSteps,
  rangeStepToValue,
  rangeValueToStep,
  stepTrimBound,
  trimMinGap,
} from '@/shared/math/trimRange';

describe('stepTrimBound', () => {
  it('moves the start by the step', () => {
    expect(stepTrimBound(10, 80, 100, 'start', 1, 5)).toBe(11);
    expect(stepTrimBound(10, 80, 100, 'start', -3, 5)).toBe(7);
  });

  it('moves the end by the step', () => {
    expect(stepTrimBound(10, 80, 100, 'end', 1, 5)).toBe(81);
    expect(stepTrimBound(10, 80, 100, 'end', -4, 5)).toBe(76);
  });

  it('stops the start at the minimum gap from the end', () => {
    expect(stepTrimBound(70, 80, 100, 'start', 20, 5)).toBe(75);
    expect(stepTrimBound(75, 80, 100, 'start', 1, 5)).toBe(75);
  });

  it('stops the end at the minimum gap from the start', () => {
    expect(stepTrimBound(10, 30, 100, 'end', -50, 5)).toBe(15);
    expect(stepTrimBound(10, 15, 100, 'end', -1, 5)).toBe(15);
  });

  it('never carries the start below 0 or the end past maxIndex', () => {
    expect(stepTrimBound(2, 80, 100, 'start', -10, 5)).toBe(0);
    expect(stepTrimBound(0, 80, 100, 'start', -1, 5)).toBe(0);
    expect(stepTrimBound(10, 98, 100, 'end', 10, 5)).toBe(100);
    expect(stepTrimBound(10, 100, 100, 'end', 1, 5)).toBe(100);
  });

  it('leaves a bound in place rather than moving it against the step', () => {
    // A range already tighter than the gap, as a wider handle can leave it.
    expect(stepTrimBound(78, 80, 100, 'start', 1, 5)).toBe(78);
    expect(stepTrimBound(78, 80, 100, 'end', -1, 5)).toBe(80);
    expect(stepTrimBound(78, 80, 100, 'start', -1, 5)).toBe(77);
    expect(stepTrimBound(78, 80, 100, 'end', 1, 5)).toBe(81);
  });

  it('does not move either bound when the gap is wider than the track', () => {
    expect(stepTrimBound(0, 3, 3, 'start', 1, 5)).toBe(0);
    expect(stepTrimBound(0, 3, 3, 'end', -1, 5)).toBe(3);
  });

  it('a zero step leaves the bound where it is', () => {
    expect(stepTrimBound(10, 80, 100, 'start', 0, 5)).toBe(10);
    expect(stepTrimBound(10, 80, 100, 'end', 0, 5)).toBe(80);
  });
});

describe('trimMinGap', () => {
  it('is five per cent of the range, rounded up, with no track width', () => {
    expect(trimMinGap(100, 0, 0)).toBe(5);
    expect(trimMinGap(101, 0, 0)).toBe(6);
    expect(trimMinGap(10, 0, 0)).toBe(1);
  });

  it('is one handle width when the handle covers more of the track than five per cent', () => {
    // A 240 dp track with a 28 dp handle: the handle spans 11.7 per cent.
    expect(trimMinGap(10_000, 240, 28)).toBe(1167);
  });

  it('stays at five per cent when the handle is narrower than that', () => {
    expect(trimMinGap(1000, 1000, 28)).toBe(50);
  });

  it('is zero for a range with a single point', () => {
    expect(trimMinGap(0, 240, 28)).toBe(0);
  });

  it('ignores a track that has not been measured yet', () => {
    expect(trimMinGap(100, 0, 28)).toBe(5);
  });
});

describe('range bar scale', () => {
  it('lets 10 to 15 be chosen on a 1 to 200 span across a 220 dp bar', () => {
    const gap = rangeMinGapSteps(220);
    const low = rangeValueToStep(10, 1, 200, 'log');
    const high = rangeValueToStep(15, 1, 200, 'log');
    expect(high - low).toBeGreaterThanOrEqual(gap);
    expect(rangeStepToValue(low, 1, 200, 'log')).toBeCloseTo(10, 0);
    expect(rangeStepToValue(high, 1, 200, 'log')).toBeCloseTo(15, 0);
  });

  it('cannot choose that range on the linear scale', () => {
    const gap = rangeMinGapSteps(220);
    const low = rangeValueToStep(10, 1, 200, 'linear');
    const high = rangeValueToStep(15, 1, 200, 'linear');
    expect(high - low).toBeLessThan(gap);
  });

  it.each(['linear', 'log'] as const)('returns the exact bounds at both ends, %s', (scale) => {
    expect(rangeStepToValue(0, 1, 200, scale)).toBe(1);
    expect(rangeStepToValue(RANGE_BAR_STEPS, 1, 200, scale)).toBe(200);
    expect(rangeValueToStep(1, 1, 200, scale)).toBe(0);
    expect(rangeValueToStep(200, 1, 200, scale)).toBe(RANGE_BAR_STEPS);
  });

  it('gives zero its own end step on a span starting at zero', () => {
    expect(rangeValueToStep(0, 0, 200, 'log')).toBe(0);
    expect(rangeStepToValue(0, 0, 200, 'log')).toBe(0);
    const first = rangeStepToValue(1, 0, 200, 'log');
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(1);
    expect(rangeStepToValue(RANGE_BAR_STEPS, 0, 200, 'log')).toBe(200);
    expect(rangeValueToStep(10, 0, 200, 'log')).toBeGreaterThan(1);
  });

  it('rises with every step on a span starting at zero', () => {
    let previous = -1;
    for (let step = 0; step <= RANGE_BAR_STEPS; step += 1) {
      const value = rangeStepToValue(step, 0, 200, 'log');
      expect(value).toBeGreaterThan(previous);
      previous = value;
    }
  });

  it('maps a span of one value to the first step', () => {
    expect(rangeValueToStep(5, 5, 5, 'log')).toBe(0);
    expect(rangeValueToStep(5, 5, 5, 'linear')).toBe(0);
    expect(rangeStepToValue(0, 5, 5, 'log')).toBe(5);
  });

  it('round-trips a step through its value', () => {
    for (const step of [1, 137, 500, 999]) {
      expect(rangeValueToStep(rangeStepToValue(step, 0, 200, 'log'), 0, 200, 'log')).toBe(step);
      expect(rangeValueToStep(rangeStepToValue(step, 3, 200, 'log'), 3, 200, 'log')).toBe(step);
    }
  });
});
