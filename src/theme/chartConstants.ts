// Plain numbers the charts share. No platform import, so the connect page's theme subset reads
// them without react-native.

/**
 * The height every view of a section or route performance panel draws its plot at: over time,
 * spread and ahead or behind. The densest of them, over time, sets it, so the panel's plot keeps
 * the same height when the view changes.
 */
export const PERFORMANCE_PLOT_HEIGHT = 220;

/**
 * What the tallest view draws around its plot, so the panel's total does not move when the view
 * changes. Ahead or behind sets it: the compare row above the plot, then the x axis, the scrub
 * reading, a two-line caption, the end line and the missing line, 164 dp on a phone 360 dp wide.
 */
export const PERFORMANCE_BELOW_PLOT_HEIGHT = 164;

/** The panel's plot and its reserve. The region under the controls and the loading placeholder both take it. */
export const PERFORMANCE_PLACEHOLDER_HEIGHT =
  PERFORMANCE_PLOT_HEIGHT + PERFORMANCE_BELOW_PLOT_HEIGHT;
