/** The widest share of a row a label may take before it wraps. */
const LABEL_MAX_SHARE = 0.4;

/**
 * The one label column width for a list of rows: the widest label's measured
 * width, capped at a share of the row so a long label wraps rather than
 * pushing every value right. Answers null until there is something to size from.
 */
export function sharedLabelWidth(labelWidths: readonly number[], rowWidth: number): number | null {
  if (labelWidths.length === 0 || !(rowWidth > 0)) return null;
  const widest = Math.max(...labelWidths);
  return Math.min(widest, Math.floor(rowWidth * LABEL_MAX_SHARE));
}
