/**
 * How a navigate row places its title and value.
 *
 * Side by side, a title and a value each take a share of one line and both are cut when the two
 * do not fit. So the row sits beside only when the drawn title, the drawn value and what the row
 * spends around them fit its width; otherwise the title wraps and the value sits under it. Past
 * the dense text cap the row always stacks.
 *
 * The decision is a pure function of measured widths, which already carry the system text size.
 */

type NavRowLayout = 'beside' | 'stacked';

interface NavRowMeasures {
  /** The row's width. Zero until it has been laid out. */
  rowWidth: number;
  /** The drawn width of the title on one line. Zero until measured. */
  titleWidth: number;
  /** The drawn width of the value on one line. Zero when there is no value or it is unmeasured. */
  valueWidth: number;
  /** What the row spends beside its text: padding, glyphs and the gaps between them. */
  chromeWidth: number;
  /** The system text size is past the dense cap. */
  largeText: boolean;
}

/** `beside` while anything is unmeasured, so a first frame does not flash a stack. */
export function navRowLayout({
  rowWidth,
  titleWidth,
  valueWidth,
  chromeWidth,
  largeText,
}: NavRowMeasures): NavRowLayout {
  if (largeText) return 'stacked';
  if (rowWidth <= 0 || titleWidth <= 0 || valueWidth <= 0) return 'beside';
  return titleWidth + valueWidth + chromeWidth <= rowWidth ? 'beside' : 'stacked';
}
