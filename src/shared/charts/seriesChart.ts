import type { Domain } from './cartesian';
import type { PlacedLabel } from './CurveChart';
import { fittedAxis } from './axisLabels';
import { chartHeight } from '@/theme';

/** One sample of a history series. `date` is epoch seconds, absent for an undated series. */
export interface SeriesSample {
  value: number;
  date?: number | null | undefined;
  /** A total still accruing, such as the running week's. */
  partial?: boolean | undefined;
}

/** A sample as the chart draws it: `x` is the date, or the order for an undated series. */
export interface SeriesDatum {
  x: number;
  y: number;
  value: number;
  date: number | null;
  /** Position in the series the caller passed, before any sample was dropped. */
  index: number;
  partial: boolean;
  /** Each further series' value at the same position, null where it has none. */
  others: (number | null)[];
}

interface SeriesChartModel {
  data: SeriesDatum[];
  xDomain: Domain;
  /** Bottom edge first, so an inverted series carries its largest value first. */
  yDomain: Domain;
  /** The values the value axis marks, top first, when they are samples' own values. */
  yMarks?: number[];
  xLabels: PlacedLabel[];
  /** Decimal places that tell neighbouring values apart over this series' range. */
  decimals: number;
}

interface SeriesChartOptions {
  formatDate: (epochSeconds: number) => string;
  /** Draw the lowest value at the top, for a time where lower is better. */
  invert?: boolean;
  /** Keep zero inside the value range, for bars that stand on it. */
  fromZero?: boolean;
  /**
   * Mark the value axis only at values some sample has, with no padding past
   * the data, for a series whose values are printed from text the engine sent
   * with each sample. The middle mark is the sample nearest the middle.
   */
  marksOnSamples?: boolean;
  /**
   * Further series drawn beside the first, read at the same positions in the
   * caller's arrays, such as a week's second total. The axis fits them too.
   */
  others?: readonly (readonly SeriesSample[])[];
  /**
   * The dates the axis spans at least, epoch seconds, so two charts stacked
   * over one time axis line up. Ignored for an undated series.
   */
  xRange?: { from: number; to: number } | undefined;
  /**
   * The plot's pixel width and the widest value label's, so the first sample starts to the
   * right of the label rather than under it. Without it the axis takes the usual padding.
   */
  clearLeft?: { plotWidth: number; labelWidth: number } | undefined;
}

/** A series of this many drawn points or fewer is read at a glance, at the glance height. */
const GLANCE_MAX_POINTS = 6;

/**
 * The plot height of a history series with `count` drawn points. A short series reads at a
 * glance, and a longer one over time.
 */
export function seriesChartHeight(count: number): number {
  return count <= GLANCE_MAX_POINTS ? chartHeight.glance : chartHeight.trend;
}

/** Share of the span added above and below the data, and either side of the dates. */
const Y_PAD = 0.1;
const X_PAD = 0.08;
/** A middle date closer than this share of the axis to an end would crowd that end's label. */
const MIDDLE_CLEARANCE = 0.25;
/** A series this long gets a middle date. */
const MIDDLE_LABEL_MIN = 5;

function decimalsFor(span: number, magnitude: number): number {
  const scale = span > 0 ? span : magnitude;
  if (scale >= 3) return 0;
  if (scale >= 0.3) return 1;
  return 2;
}

/**
 * The axes of an insight history chart. A dated series is placed on its dates,
 * so a gap between two efforts takes the width it lasted, and the date labels
 * sit on samples: the first, the last, and the one nearest the middle when it
 * clears both ends.
 */
export function seriesChartModel(
  samples: readonly SeriesSample[],
  {
    formatDate,
    invert = false,
    fromZero = false,
    marksOnSamples = false,
    others = [],
    xRange,
    clearLeft,
  }: SeriesChartOptions
): SeriesChartModel | null {
  const usable = samples
    .map((sample, index) => ({ sample, index }))
    .filter(({ sample }) => Number.isFinite(sample.value));
  if (usable.length < 2) return null;

  const dates = usable.map(({ sample }) => sample.date);
  const dated =
    dates.every((date): date is number => typeof date === 'number' && Number.isFinite(date)) &&
    Math.max(...dates) > Math.min(...dates);

  const data: SeriesDatum[] = usable.map(({ sample, index }, order) => ({
    x: dated ? (sample.date as number) : order,
    y: sample.value,
    value: sample.value,
    date: dated ? (sample.date as number) : null,
    index,
    partial: sample.partial === true,
    others: others.map((series) => {
      const value = series[index]?.value;
      return value != null && Number.isFinite(value) ? value : null;
    }),
  }));
  data.sort((a, b) => a.x - b.x);

  const values = data.flatMap((d) => [d.value, ...d.others.filter((v): v is number => v !== null)]);
  const min = fromZero ? Math.min(0, ...values) : Math.min(...values);
  const max = fromZero ? Math.max(0, ...values) : Math.max(...values);
  const magnitude = Math.max(Math.abs(min), Math.abs(max));
  const span = max - min;
  const pad = marksOnSamples ? 0 : (span > 0 ? span : Math.max(magnitude, 1)) * Y_PAD;
  // A bar's length is its value, so the edge it stands on gets no padding.
  let bottom = fromZero && min === 0 ? 0 : min - pad;
  let top = fromZero && max === 0 ? 0 : max + pad;
  let yMarks: number[] | undefined;
  if (marksOnSamples) {
    const middle = (min + max) / 2;
    const nearest = values.reduce((best, v) =>
      Math.abs(v - middle) < Math.abs(best - middle) ? v : best
    );
    yMarks = invert ? [min, nearest, max] : [max, nearest, min];
  } else {
    const axis = fittedAxis(values, { baseline: fromZero ? 'zero' : 'free' });
    bottom = axis.low;
    top = axis.high;
    yMarks = invert ? axis.ticks : [...axis.ticks].reverse();
  }
  const yDomain: Domain = invert ? [top, bottom] : [bottom, top];

  const xs = data.map((d) => d.x);
  const spanned = dated && xRange ? [xRange.from, xRange.to] : [];
  const first = Math.min(...xs, ...spanned);
  const last = Math.max(...xs, ...spanned);
  const xSpan = last - first;
  const leftShare =
    clearLeft && clearLeft.plotWidth > 0
      ? Math.max(X_PAD, clearLeft.labelWidth / clearLeft.plotWidth)
      : X_PAD;
  const domainSpan = xSpan / (1 - leftShare - X_PAD);
  const xDomain: Domain =
    leftShare === X_PAD
      ? [first - xSpan * X_PAD, last + xSpan * X_PAD]
      : [first - domainSpan * leftShare, last + domainSpan * X_PAD];

  const xLabels: PlacedLabel[] = [];
  if (dated) {
    xLabels.push({ label: formatDate(first), value: first });
    if (data.length >= MIDDLE_LABEL_MIN) {
      const centre = (first + last) / 2;
      const middle = data.reduce((best, d) =>
        Math.abs(d.x - centre) < Math.abs(best.x - centre) ? d : best
      );
      const share = (middle.x - first) / xSpan;
      if (share >= MIDDLE_CLEARANCE && share <= 1 - MIDDLE_CLEARANCE) {
        xLabels.push({ label: formatDate(middle.x), value: middle.x });
      }
    }
    xLabels.push({ label: formatDate(last), value: last });
  }

  return {
    data,
    xDomain,
    yDomain,
    ...(yMarks ? { yMarks } : {}),
    xLabels,
    decimals: decimalsFor(span, magnitude),
  };
}
