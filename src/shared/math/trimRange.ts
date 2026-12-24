/**
 * The bounds of a trimmed index range, as every trim control moves them.
 *
 * These run on the UI thread inside pan gestures as well as on the JS thread for
 * buttons and screen reader actions, so a drag, a step and an action all clamp the
 * same way.
 */

import { spacing } from '@/theme';

export type TrimBound = 'start' | 'end';

/** The fewest points a section can hold, which the engine refuses a bounds edit below. */
const MIN_SECTION_POINTS = 5;

/** Whether the range from `start` to `end`, both kept, holds enough points to save. */
export function keepsEnoughPoints(start: number, end: number): boolean {
  return end - start + 1 >= MIN_SECTION_POINTS;
}

/** The smallest part of the range a trim keeps, as a fraction of it. */
const MIN_KEPT_FRACTION = 0.05;

/**
 * The fewest intervals a trim keeps between its bounds: five per cent of the range, or
 * one handle width of the track when that is wider, so two handles never cover each other.
 * A track not yet measured passes 0 and counts only the five per cent. Both are required so
 * no caller can leave the handle out and quietly keep the narrow gap.
 */
export function trimMinGap(maxIndex: number, trackWidth: number, handleSize: number): number {
  'worklet';
  if (maxIndex <= 0) return 0;
  const byFraction = Math.ceil(maxIndex * MIN_KEPT_FRACTION);
  const byHandle = trackWidth > 0 ? Math.ceil((maxIndex * handleSize) / trackWidth) : 0;
  return Math.max(byFraction, byHandle);
}

/**
 * Where `bound` lands after moving `delta` points, held between 0 and `maxIndex` and at
 * least `minGap` from the other bound. A range already tighter than the gap leaves the
 * bound in place rather than moving it against the step.
 */
export function stepTrimBound(
  start: number,
  end: number,
  maxIndex: number,
  bound: TrimBound,
  delta: number,
  minGap: number
): number {
  'worklet';
  const current = bound === 'start' ? start : end;
  const lowest = bound === 'start' ? 0 : start + minGap;
  const highest = bound === 'start' ? end - minGap : maxIndex;
  const target = Math.max(0, Math.min(current + delta, maxIndex));
  if (target > current) return Math.max(current, Math.min(target, highest));
  if (target < current) return Math.min(current, Math.max(target, lowest));
  return current;
}

/**
 * How a range bar maps a value to one of its steps and back.
 *
 * A linear bar spreads the span evenly, which suits dates. A logarithmic bar spreads
 * ratios evenly, so a library with one very long activity still leaves room to pick a
 * short range. A logarithm has no zero, so a span that starts at or below zero gives
 * zero its own first step and spreads the other steps from a floor of a thousandth of
 * the span's top to that top.
 */

export type RangeScale = 'linear' | 'log';

/** The span is cut into this many steps. */
export const RANGE_BAR_STEPS = 1000;
/** Two handles stay at least this far apart, in dp, so each keeps a touch area of its own. */
const RANGE_HANDLE_GAP = spacing.sm;
/** Where a logarithmic span that starts at zero begins, as a fraction of its top. */
const LOG_FLOOR_FRACTION = 1e-3;

const clampStep = (step: number) => Math.max(0, Math.min(RANGE_BAR_STEPS, step));

/** The bottom of the logarithmic part of the span, and the step it sits on. */
const logBase = (min: number, max: number) =>
  min > 0 ? { floor: min, firstStep: 0 } : { floor: max * LOG_FLOOR_FRACTION, firstStep: 1 };

export function rangeValueToStep(
  value: number,
  min: number,
  max: number,
  scale: RangeScale
): number {
  'worklet';
  if (!(max > min)) return 0;
  if (value <= min) return 0;
  if (value >= max) return RANGE_BAR_STEPS;
  if (scale === 'linear')
    return clampStep(Math.round(((value - min) / (max - min)) * RANGE_BAR_STEPS));
  const { floor, firstStep } = logBase(min, max);
  if (value <= floor) return firstStep;
  const fraction = Math.log(value / floor) / Math.log(max / floor);
  return clampStep(Math.round(firstStep + fraction * (RANGE_BAR_STEPS - firstStep)));
}

export function rangeStepToValue(
  step: number,
  min: number,
  max: number,
  scale: RangeScale
): number {
  'worklet';
  if (step <= 0) return min;
  if (step >= RANGE_BAR_STEPS) return max;
  if (scale === 'linear') return min + (step / RANGE_BAR_STEPS) * (max - min);
  const { floor, firstStep } = logBase(min, max);
  const fraction = (step - firstStep) / (RANGE_BAR_STEPS - firstStep);
  return floor * Math.pow(max / floor, fraction);
}

/** The fewest steps between two handles on a bar this wide. */
export function rangeMinGapSteps(trackWidth: number): number {
  'worklet';
  return trackWidth > 0 ? Math.ceil((RANGE_BAR_STEPS * RANGE_HANDLE_GAP) / trackWidth) : 1;
}
