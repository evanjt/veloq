/**
 * Pure choices behind the section and route performance panel: which views
 * it offers, each named by the question it answers, and which attempt its
 * card opens on.
 */

import type { ScatterChartPoint } from './scatterData';

/** The views the panel can show. A further view is one more member and one more branch. */
export type PerformancePlotType = 'scatter' | 'histogram' | 'delta';

/** Each view is named by the question it answers, never by its chart type. */
export const PLOT_LABEL_KEYS = {
  scatter: 'sections.viewOverTime',
  histogram: 'sections.viewSpread',
  delta: 'sections.viewAheadOrBehind',
} as const satisfies Record<PerformancePlotType, string>;

/** The fewest counted attempts that draw a plot; fewer read as the engine's comparison and rows. */
const PLOT_MIN_ATTEMPTS = 3;

/** What the panel draws for a history: the attempts as rows under three counted, else the plot. */
export function performanceViewKind(countedAttempts: number): 'rows' | 'plot' {
  return countedAttempts < PLOT_MIN_ATTEMPTS ? 'rows' : 'plot';
}

/** Whether an attempt counts toward the plot: not excluded and inside the distance band. */
export function isCountedAttempt(point: ScatterChartPoint): boolean {
  return point.isExcluded !== true && point.outsideDistanceBand !== true;
}

/** Whether the direction word and arrow are drawn: only when both directions have attempts. */
export function showsDirectionRow(forwardCount: number, reverseCount: number): boolean {
  return forwardCount > 0 && reverseCount > 0;
}

/** The attempts the plot draws: those at other distances only while the toggle is on. */
export function visibleAttempts<T extends { outsideDistanceBand?: boolean | undefined }>(
  points: readonly T[],
  showOther: boolean
): T[] {
  return showOther ? [...points] : points.filter((point) => point.outsideDistanceBand !== true);
}

/**
 * The views offered, in their fixed order. Over time always, Spread when the
 * engine has bins for the direction, Ahead or behind when it has lap curves.
 */
export function availablePlots(data: {
  histogram: boolean;
  curves: boolean;
}): PerformancePlotType[] {
  const plots: PerformancePlotType[] = ['scatter'];
  if (data.histogram) plots.push('histogram');
  if (data.curves) plots.push('delta');
  return plots;
}

/**
 * The view menu for the views available: its options, and whether it is
 * disabled. One view leaves nothing to choose, so the menu stays drawn and
 * reads that view rather than vanishing.
 */
export function performanceViewMenu(available: readonly PerformancePlotType[]): {
  options: PerformancePlotType[];
  disabled: boolean;
} {
  return { options: [...available], disabled: available.length < 2 };
}

/**
 * The attempt the card opens on, so it is never empty: this activity when the
 * shown attempts hold it, else the most recent attempt that is counted and
 * inside the distance band, else the most recent counted attempt, else the
 * most recent one.
 */
export function initialAttempt(
  shown: readonly ScatterChartPoint[],
  thisActivityId: string | undefined
): ScatterChartPoint | undefined {
  if (thisActivityId !== undefined) {
    const own = shown.find((point) => point.activityId === thisActivityId);
    if (own) return own;
  }
  const latest = (points: readonly ScatterChartPoint[]) =>
    points.reduce<ScatterChartPoint | undefined>(
      (newest, point) =>
        newest === undefined || point.date.getTime() >= newest.date.getTime() ? point : newest,
      undefined
    );
  const counted = shown.filter((point) => point.isExcluded !== true);
  return (
    latest(counted.filter((point) => point.outsideDistanceBand !== true)) ??
    latest(counted) ??
    latest(shown)
  );
}
