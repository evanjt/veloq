import { FfiTotalsBucket, type FitnessScreenData } from 'veloqrs';

import { fromEngineSportFamily } from '@/shared/activity/engineSportFamily';
import type { SportFamily } from '@/shared/activity/sportCategories';
import { metersToLongDistance } from '@/shared/format/format';
import type { SeasonMetric } from '@/features/stats/light';

/** One span of the engine's volume read: its bars, totals and averages. */
export type VolumeSpan = FitnessScreenData['volume'][number];

/** The figures a bar, a total or an average carries, as the engine summed them. */
interface VolumeFigures {
  movingSeconds: number;
  metres: number;
  load: number;
}

/** The families that never carry a distance, so a choice of only these has none to draw. */
const DISTANCELESS: ReadonlySet<SportFamily> = new Set<SportFamily>(['Strength']);

/** One sport's part of a bar, in the page's measure. */
interface VolumeSegment {
  family: SportFamily;
  value: number;
}

/** One bar: its first day, whether it is still running, its sports in the row's order and their sum. */
export interface VolumeBar {
  startDay: string;
  partial: boolean;
  segments: VolumeSegment[];
  value: number;
  /** Activities in the bar. */
  count: number;
}

interface VolumeView {
  /** Day bars rather than week bars. */
  days: boolean;
  bars: VolumeBar[];
  /** The range's total in the measure. */
  total: number;
  /** The mean of the bars that have ended, null when none has. */
  average: number | null;
  /** The index of the highest bar, null when every bar is empty. */
  highest: number | null;
  /** The measure is distance and every sport chosen has none. */
  noDistance: boolean;
}

/** A figure in the page's measure: decimal hours, long distance or load. */
function volumeMeasure(figures: VolumeFigures, measure: SeasonMetric, isMetric: boolean): number {
  if (measure === 'hours') return figures.movingSeconds / 3600;
  if (measure === 'distance') return metersToLongDistance(figures.metres, isMetric);
  return figures.load;
}

/**
 * The chosen sports' share of the engine's span, none chosen meaning every sport. The engine
 * buckets and sums each sport; this keeps the chosen ones and adds them up, so a bar, the total
 * and the average are the sums of the engine's own figures for those sports.
 */
export function volumeView(
  span: VolumeSpan,
  chosen: readonly SportFamily[],
  measure: SeasonMetric,
  isMetric: boolean
): VolumeView {
  const every = chosen.length === 0;
  const keeps = (family: SportFamily) => every || chosen.includes(family);
  const noDistance = measure === 'distance' && !every && chosen.every((f) => DISTANCELESS.has(f));

  let highest: number | null = null;
  let highestValue = 0;
  const bars = span.bars.map((bar, index) => {
    const segments: VolumeSegment[] = [];
    let count = 0;
    for (const cell of bar.cells) {
      const family = fromEngineSportFamily(cell.family);
      if (!keeps(family)) continue;
      count += cell.figures.count;
      const value = volumeMeasure(cell.figures, measure, isMetric);
      if (value > 0) segments.push({ family, value });
    }
    const value = segments.reduce((sum, segment) => sum + segment.value, 0);
    if (value > highestValue) {
      highestValue = value;
      highest = index;
    }
    return { startDay: bar.startDay, partial: bar.partial, segments, value, count };
  });

  const total = every
    ? volumeMeasure(span.total, measure, isMetric)
    : span.bySport
        .filter((cell) => keeps(fromEngineSportFamily(cell.family)))
        .reduce((sum, cell) => sum + volumeMeasure(cell.figures, measure, isMetric), 0);

  let average: number | null = null;
  if (span.average) {
    average = every
      ? volumeMeasure(span.average, measure, isMetric)
      : span.sportAverages
          .filter((cell) => keeps(fromEngineSportFamily(cell.family)))
          .reduce((sum, cell) => sum + volumeMeasure(cell.average, measure, isMetric), 0);
  }

  return {
    days: span.bucket === FfiTotalsBucket.Day,
    bars,
    total,
    average,
    highest,
    noDistance,
  };
}

/**
 * The bar a day falls in: the day's own bar, or the week bar that opened on or before it. -1
 * for none, or a day outside the bars.
 */
export function volumeBarOf(bars: readonly VolumeBar[], day: string | null, days: boolean): number {
  if (!day) return -1;
  if (days) return bars.findIndex((bar) => bar.startDay === day);
  for (let i = bars.length - 1; i >= 0; i--) {
    const bar = bars[i];
    if (bar && bar.startDay <= day) return i;
  }
  return -1;
}
