// The totals row of the activities table. The engine sums each figure over the rows that carry
// it; this shapes one figure for the row: its sum, and when only some rows carry it, how many
// of the rows the sum adds up.

import type { FfiFeedSum, FfiFeedTotals } from './schema';

/** One figure of a total. `partial` is set when only some rows carry it. */
export type FigureTotal = {
  sum: number;
  partial: { carried: number; of: number } | null;
};

/** The columns a totals row carries a figure under. */
export type TotalColumn = 'distance' | 'time' | 'climb' | 'load';

/**
 * The figure a total row shows under each column, or null when no row carries it: a column with
 * no row carrying the figure shows nothing, rather than a zero.
 */
export function figureTotal(figure: FfiFeedSum, count: number): FigureTotal | null {
  if (figure.rows === 0) return null;
  return {
    sum: figure.sum,
    partial: figure.rows < count ? { carried: figure.rows, of: count } : null,
  };
}

/** The figures of a totals answer, by the column each sits under. */
export function totalsByColumn(totals: FfiFeedTotals): Record<TotalColumn, FigureTotal | null> {
  return {
    distance: figureTotal(totals.distance, totals.count),
    time: figureTotal(totals.movingTime, totals.count),
    climb: figureTotal(totals.climb, totals.count),
    load: figureTotal(totals.load, totals.count),
  };
}
