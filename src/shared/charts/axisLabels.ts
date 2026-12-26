import { yForValue, type Domain } from './cartesian';
import { DENSE_TEXT_SCALE } from '@/shared/ui/DenseText';
import { finiteExtent } from './extent';

/** One labelled value on a value axis. */
export interface AxisTick {
  value: number;
  label: string;
  testID?: string | undefined;
}

/**
 * The height of one value label's box at the system text size. A label is capped at the dense
 * scale, so its box grows with the text up to that cap and never shrinks below `base`.
 */
export function yLabelBoxHeight(base: number, fontScale: number): number {
  return Math.ceil(base * Math.min(Math.max(fontScale, 1), DENSE_TEXT_SCALE));
}

/** What a value axis drawn inside its plot needs to place itself. */
interface YAxisLayoutInput {
  /** The plot box's size, which the labels share. */
  width: number;
  height: number;
  /** The plot's top and bottom padding inside the box. */
  padding: { top?: number; bottom?: number };
  values: readonly number[];
  domain: Domain;
  /** The height of one label's box. */
  labelHeight: number;
}

interface YAxisLayout {
  /** The plot's horizontal extent: the whole box, since no gutter takes any of it. */
  plot: { left: number; right: number };
  /** The top of each label box, in the order of `values`. */
  labelTops: number[];
}

/**
 * Labels drawn inside the plot at its left edge, each just above its
 * gridline so the line stays readable. The projection is the canvas's own, so
 * a label and its gridline meet. A label with no room above its line sits
 * under it, and none leaves the box. Two labels that would overlap are spread
 * apart: the lower moves down, then the upper moves up into the room above it,
 * so a pair of labels never prints on top of each other.
 */
export function yAxisLayout(input: YAxisLayoutInput): YAxisLayout {
  const { width, height, padding, values, domain, labelHeight } = input;
  const box = {
    left: 0,
    right: 0,
    top: padding.top ?? 0,
    bottom: height - (padding.bottom ?? 0),
  };
  const lowest = Math.max(0, height - labelHeight);
  const labelTops = values.map((value) => {
    const line = yForValue(value, domain, box);
    const above = line - labelHeight;
    return Math.min(lowest, above >= 0 ? above : Math.max(0, line));
  });
  // Labels in the order they print, top to bottom.
  const order = labelTops
    .map((_, i) => i)
    .sort((a, b) => (labelTops[a] ?? 0) - (labelTops[b] ?? 0));
  // Downward: no label starts above the bottom of the one above it.
  for (let k = 1; k < order.length; k++) {
    const upper = order[k - 1] ?? 0;
    const here = order[k] ?? 0;
    labelTops[here] = Math.max(labelTops[here] ?? 0, (labelTops[upper] ?? 0) + labelHeight);
  }
  // Upward: from the bottom, each label stays in the box and clears the one below it.
  for (let k = order.length - 1; k >= 0; k--) {
    const here = order[k] ?? 0;
    const below = k + 1 < order.length ? labelTops[order[k + 1] ?? 0] : undefined;
    const ceiling = below === undefined ? lowest : below - labelHeight;
    labelTops[here] = Math.max(0, Math.min(labelTops[here] ?? 0, ceiling, lowest));
  }
  return { plot: { left: 0, right: width }, labelTops };
}

/** The step of 1, 2 or 5 times a power of ten at or above `raw`. */
function niceStep(raw: number): number {
  const power = 10 ** Math.floor(Math.log10(raw));
  const fraction = raw / power;
  const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10;
  return nice * power;
}

/** Decimal places that print a multiple of `step` exactly. */
function stepDecimals(step: number): number {
  return Math.max(0, -Math.floor(Math.log10(step)));
}

/**
 * A value axis over `extent`: the ends rounded out to a step of 1, 2 or 5 times
 * a power of ten, and a tick on every step. `intervals` is the step count aimed
 * for, the result may take one more where rounding out crosses a step.
 */
export function niceScale(
  extent: Domain,
  intervals: number
): { domain: Domain; ticks: number[]; step: number } {
  let lo = Math.min(extent[0], extent[1]);
  let hi = Math.max(extent[0], extent[1]);
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
    lo = 0;
    hi = 1;
  }
  if (hi === lo) {
    if (hi === 0) hi = 1;
    else if (lo > 0) lo = 0;
    else hi = 0;
  }
  const step = niceStep((hi - lo) / Math.max(1, intervals));
  const decimals = stepDecimals(step);
  const scale = 10 ** decimals;
  // Adding zero turns a rounded -0 into 0, so no tick prints as negative zero.
  const round = (n: number) => Math.round(n * scale) / scale + 0;
  const start = round(Math.floor(lo / step + 1e-9) * step);
  const end = round(Math.ceil(hi / step - 1e-9) * step);
  const ticks: number[] = [];
  for (let i = 0; start + i * step <= end + step / 2; i++) ticks.push(round(start + i * step));
  return { domain: [start, end], ticks, step };
}

export type ValueAxis = { low: number; high: number; ticks: number[] };

/**
 * What a value axis is written in. A linear unit multiplies the stored value
 * by `factor` for display (3.6 turns m/s into km/h), and a duration is seconds.
 */
export type AxisUnit = { kind: 'linear'; factor: number } | { kind: 'duration'; signed?: boolean };

/** The seconds steps a duration axis may use, whole seconds, minutes or hours. */
const DURATION_STEPS = [
  1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10_800, 21_600, 43_200, 86_400,
];

function durationAxis(low: number, high: number, intervals: number): ValueAxis {
  const span = Math.max(high - low, 1);
  const step =
    DURATION_STEPS.find((candidate) => Math.ceil(span / candidate) <= intervals) ??
    (DURATION_STEPS[DURATION_STEPS.length - 1] as number);
  const first = Math.floor(low / step) * step;
  const last = Math.max(Math.ceil(high / step) * step, first + step);
  const ticks: number[] = [];
  for (let t = first; t <= last; t += step) ticks.push(t);
  return { low: first, high: last, ticks };
}

/**
 * A value axis over every finite value, rounded out to round values of the
 * unit the reader sees: 1, 2 or 5 times a power of ten for a plain or linear
 * unit, whole seconds, minutes or hours for a duration. `zero` pins the low
 * end at or below zero, which bars and areas need for their length to mean
 * something.
 */
export function valueAxis(
  values: readonly number[],
  zero: boolean,
  intervals = 4,
  unit?: AxisUnit
): ValueAxis {
  const extent = finiteExtent(values);
  const low = extent ? (zero ? Math.min(0, extent.min) : extent.min) : 0;
  const high = extent ? (zero ? Math.max(0, extent.max) : extent.max) : 1;
  if (unit?.kind === 'duration') return durationAxis(low, high, intervals);
  const factor = unit?.kind === 'linear' && unit.factor > 0 ? unit.factor : 1;
  const scale = niceScale([low * factor, high * factor], intervals);
  return {
    low: scale.domain[0] / factor,
    high: scale.domain[1] / factor,
    ticks: scale.ticks.map((tick) => tick / factor),
  };
}

/** At most `max` ticks over a span of seconds, on a step of whole seconds, minutes or hours. */
export function durationTicks(domain: [number, number], max: number): number[] {
  const [low, high] = domain;
  let ticks: number[] = [];
  for (const step of DURATION_STEPS) {
    ticks = [];
    for (let t = Math.ceil(low / step) * step; t <= high; t += step) ticks.push(t);
    if (ticks.length <= max) return ticks;
  }
  return ticks;
}

/** Where a fitted axis sits against zero. */
type AxisBaseline = 'zero' | 'free' | 'signed';

/** The share of a free axis' domain the data should span, and the padding that leaves around it. */
const TARGET_SHARE = 0.65;
const FIT_PAD = 0.1;
/** The steps a fitted axis may take, as multiples of a power of ten. */
const FIT_MANTISSAS = [1, 2, 2.5, 5];

/** Round steps from largest to smallest around `span`, in the displayed unit. */
function fitSteps(span: number, unit: AxisUnit | undefined): number[] {
  if (unit?.kind === 'duration') {
    const wholeMinutes = span >= 120;
    return DURATION_STEPS.filter((step) => !wholeMinutes || step >= 60).reverse();
  }
  const top = Math.floor(Math.log10(Math.max(span, Number.MIN_VALUE)));
  const steps: number[] = [];
  for (let power = top + 1; power >= top - 3; power--) {
    for (const mantissa of [...FIT_MANTISSAS].reverse()) steps.push(mantissa * 10 ** power);
  }
  return steps;
}

/**
 * A value axis fitted to its data, in the displayed unit, whose ends are
 * rounded out to the tick step so no value is cut.
 * - `zero`: bars and zero-based quantities keep zero at one end.
 * - `free`: a line fits its data, padded so the data spans about 65 % of the
 *   domain, and the step is the round one that comes nearest.
 * - `signed`: as `free`, with zero kept inside the domain.
 * `intervals` is the step count aimed for. `minSpan` is the least data range
 * the axis draws, in the displayed unit: a closer range is widened upward from
 * its low, and never below zero, so a steady series does not fill the plot.
 * `floor` is the lowest value a quantity can take: padding never takes the
 * axis below it while the data itself is at or above it.
 */
export function fittedAxis(
  values: readonly number[],
  options: {
    baseline: AxisBaseline;
    unit?: AxisUnit;
    intervals?: number;
    minSpan?: number;
    floor?: number;
  }
): ValueAxis {
  const { baseline, unit } = options;
  const intervals = options.intervals ?? 4;
  if (baseline === 'zero') return valueAxis(values, true, intervals, unit);
  const extent = finiteExtent(values);
  if (!extent) return valueAxis([], false, intervals, unit);
  const factor = unit?.kind === 'linear' && unit.factor > 0 ? unit.factor : 1;
  let lo = extent.min * factor;
  let hi = extent.max * factor;
  if (baseline === 'signed') {
    lo = Math.min(lo, 0);
    hi = Math.max(hi, 0);
  }
  const { minSpan } = options;
  const widened = minSpan !== undefined && minSpan > 0 && hi - lo < minSpan;
  if (widened) hi = lo + minSpan;
  if (hi === lo) return valueAxis(values, baseline === 'signed', intervals, unit);
  const pad = (hi - lo) * FIT_PAD;
  const rawLo = baseline === 'signed' && lo === 0 ? 0 : lo - pad;
  const { floor } = options;
  const paddedLo =
    floor !== undefined && lo >= floor
      ? Math.max(rawLo, floor)
      : widened && lo >= 0
        ? Math.max(rawLo, 0)
        : rawLo;
  // A widened range already holds its spare above the data.
  const paddedHi = (baseline === 'signed' && hi === 0) || widened ? hi : hi + pad;
  const dataSpan = hi - lo;
  let best: { step: number; first: number; last: number; error: number } | null = null;
  for (const step of fitSteps(paddedHi - paddedLo, unit)) {
    const first = Math.floor(paddedLo / step + 1e-9) * step;
    const last = Math.ceil(paddedHi / step - 1e-9) * step;
    const count = Math.round((last - first) / step);
    if (count < 2 || count > intervals + 2) continue;
    const error = Math.abs(dataSpan / (last - first) - TARGET_SHARE);
    if (best === null || error < best.error - 1e-9) best = { step, first, last, error };
  }
  if (best === null) return valueAxis(values, baseline === 'signed', intervals, unit);
  const decimals = unit?.kind === 'duration' ? 0 : stepDecimals(best.step) + 1;
  const round = (n: number) => Math.round(n * 10 ** decimals) / 10 ** decimals + 0;
  const ticks: number[] = [];
  const count = Math.round((best.last - best.first) / best.step);
  for (let i = 0; i <= count; i++) ticks.push(round((best.first + i * best.step) / factor));
  return { low: ticks[0] as number, high: ticks[ticks.length - 1] as number, ticks };
}

const HOUR = 3_600_000;
const DAY = 86_400_000;

export type TimeTickUnit = 'hour' | 'day' | 'week' | 'month' | 'year';
type TimeStep = { unit: TimeTickUnit; every: number };

const TIME_STEPS: TimeStep[] = [
  ...[1, 3, 6, 12].map((every): TimeStep => ({ unit: 'hour', every })),
  ...[1, 2].map((every): TimeStep => ({ unit: 'day', every })),
  ...[1, 2].map((every): TimeStep => ({ unit: 'week', every })),
  ...[1, 2, 3, 6].map((every): TimeStep => ({ unit: 'month', every })),
  ...[1, 2, 5, 10, 20, 50, 100].map((every): TimeStep => ({ unit: 'year', every })),
];

const MONDAY_EPOCH_DAY = 4;

/** The ticks of one step inside the domain, on calendar boundaries in UTC. */
function stepTicks(low: number, high: number, step: TimeStep): number[] {
  const out: number[] = [];
  if (step.unit === 'hour' || step.unit === 'day' || step.unit === 'week') {
    const size = step.unit === 'hour' ? HOUR : step.unit === 'day' ? DAY : 7 * DAY;
    const unit = size * step.every;
    const origin = step.unit === 'week' ? MONDAY_EPOCH_DAY * DAY : 0;
    for (let t = origin + Math.ceil((low - origin) / unit) * unit; t <= high; t += unit)
      out.push(t);
    return out;
  }
  const start = new Date(low);
  const perUnit = step.unit === 'year' ? 12 : 1;
  const every = step.every * perUnit;
  let index = start.getUTCFullYear() * 12 + start.getUTCMonth();
  index = Math.ceil(index / every) * every;
  for (; ; index += every) {
    const t = Date.UTC(Math.floor(index / 12), index % 12, 1);
    if (t > high) break;
    if (t >= low) out.push(t);
  }
  return out;
}

/**
 * At most `max` ticks over a span of milliseconds, on the hour, day, Monday,
 * month or year boundaries of UTC, whichever step is the first to fit. Only
 * the values are chosen here, the caller writes the labels.
 */
export function timeTickValues(
  domain: [number, number],
  max: number
): { unit: TimeTickUnit; ticks: number[] } {
  const [low, high] = domain;
  for (const step of TIME_STEPS) {
    const ticks = stepTicks(low, high, step);
    if (ticks.length <= max) return { unit: step.unit, ticks };
  }
  // A span of centuries: widen the year step until it fits.
  for (let every = 100; ; every *= 2) {
    const ticks = stepTicks(low, high, { unit: 'year', every });
    if (ticks.length <= max) return { unit: 'year', ticks };
  }
}

/** A tick on a calendar axis: month starts or Mondays, the year shown on the first and where it changes. */
export interface CalendarTick {
  value: number;
  unit: 'week' | 'month' | 'year';
  showYear: boolean;
}

const WEEK_SPAN_LIMIT_DAYS = 42;

/**
 * Calendar ticks over a span of milliseconds, in the viewer's local time:
 * Mondays for a span under about six weeks, else month starts, widened to
 * every 2, 3 or 6 months and then to years until at most `max` fit. The year
 * is shown on the first tick and on each tick that starts a new year.
 */
export function calendarTicks(from: number, to: number, max: number): CalendarTick[] {
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || max < 1) return [];
  const start = new Date(from);
  const end = new Date(to);
  const out: { value: number; unit: CalendarTick['unit'] }[] = [];
  if ((to - from) / DAY < WEEK_SPAN_LIMIT_DAYS) {
    const monday = new Date(start.getFullYear(), start.getMonth(), start.getDate());
    monday.setDate(monday.getDate() + ((8 - monday.getDay()) % 7));
    if (monday.getTime() < from) monday.setDate(monday.getDate() + 7);
    for (let every = 1; ; every *= 2) {
      out.length = 0;
      const day = new Date(monday);
      while (day.getTime() <= to) {
        out.push({ value: day.getTime(), unit: 'week' });
        day.setDate(day.getDate() + 7 * every);
      }
      if (out.length <= max) break;
    }
  } else {
    const startIndex = start.getFullYear() * 12 + start.getMonth();
    const endIndex = end.getFullYear() * 12 + end.getMonth();
    for (const every of [1, 2, 3, 6, 12, 24, 60, 120, 240, 600]) {
      out.length = 0;
      for (let index = Math.ceil(startIndex / every) * every; index <= endIndex; index += every) {
        const value = new Date(Math.floor(index / 12), index % 12, 1).getTime();
        if (value >= from && value <= to) {
          out.push({ value, unit: every >= 12 ? 'year' : 'month' });
        }
      }
      if (out.length <= max) break;
    }
  }
  let previousYear = Number.NaN;
  return out.map((tick) => {
    const year = new Date(tick.value).getFullYear();
    const showYear = year !== previousYear;
    previousYear = year;
    return { ...tick, showYear };
  });
}
