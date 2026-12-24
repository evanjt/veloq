/** The limits a plot draws between, as the engine states them. */
export interface PlotScale {
  low: number;
  high: number;
}

/** The least span a fitness or fatigue plot draws, in points, so a steady month stays mid-plot. */
const LOAD_PLOT_SPAN = 10;

/**
 * The limits for a series the engine sent none for: the lowest and highest value rounded outward,
 * widened to `LOAD_PLOT_SPAN` about the middle and never below zero unless a value is. Mirrors
 * the engine's rule, so a read without a scale draws as one with it.
 */
export function plotScaleOf(values: readonly number[], minSpan = LOAD_PLOT_SPAN): PlotScale {
  const finite = values.filter(Number.isFinite);
  if (finite.length === 0) return { low: 0, high: minSpan };
  const min = Math.min(...finite);
  const max = Math.max(...finite);
  let low = Math.floor(min);
  let high = Math.ceil(max);
  const spare = minSpan - (high - low);
  if (spare > 0) {
    low -= Math.floor(spare / 2);
    high += spare - Math.floor(spare / 2);
  }
  const floorAt = Math.min(Math.floor(min), 0);
  if (low < floorAt) {
    high += floorAt - low;
    low = floorAt;
  }
  return { low, high };
}
