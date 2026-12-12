// Plain numbers the charts share. No platform import, so the connect page's theme subset reads
// them without react-native.

import { spacingTokens, typeTokens } from './tokens.generated';

/**
 * The plot area's height by the chart's job, in dp. Each is the plot alone, never a header, a
 * readout or an axis: spark is a mark with no axis, strip a row of marks under another plot, glance
 * a plot read at a look, trend a series read over time, detail a plot that is scrubbed.
 */
export const chartHeight = {
  spark: 24,
  strip: 32,
  glance: 96,
  trend: 140,
  detail: 180,
} as const;

/**
 * The height every view of a section or route performance panel draws its plot at: over time,
 * spread and ahead or behind. The detail height, so the panel's plot keeps the same height
 * when the view changes.
 */
export const PERFORMANCE_PLOT_HEIGHT = chartHeight.detail;

/**
 * The loading placeholder's height: the plot and the one-row legend under it, which is what the
 * view the panel opens on (over time) draws. A view takes its own height once loaded.
 */
export const PERFORMANCE_PLACEHOLDER_HEIGHT =
  PERFORMANCE_PLOT_HEIGHT + typeTokens.caption.lineHeight + spacingTokens['space-xs'];
