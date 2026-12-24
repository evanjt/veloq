// Pure hit-test for the sections-tab scrub gesture.
//
// The scrub lets the user long-press a section row and drag through the list
// to highlight rows. We resolve the finger's window-Y to a row index via
// arithmetic against row 0's measured pageY and a single row-height sample.
// Measuring row 0 directly (via measureInWindow at scrub start) avoids the
// off-by-one drift we saw when we tried to derive the first-row top from
// listContainer + paddingTop on Android.

interface ScrubHitTestParams {
  /** Finger position in window coordinates (matches RNGH Pan `absoluteY`). */
  pageY: number;
  /**
   * Window-Y the first row would have at scroll offset zero: its measured
   * window-Y plus the offset it was measured at. Scrolling then moves the
   * finger's position in the list by `scrollOffset` alone, with no second
   * count of the scroll.
   */
  firstRowTopY: number;
  /** Measured outer-row height (captured from the first row's onLayout). */
  rowHeight: number;
  /** FlatList scrollOffset.y at the moment the test runs. */
  scrollOffset: number;
  /** Number of rows currently in the list. */
  rowCount: number;
  /**
   * Measured height of every row, in list order. A section crossed in both
   * directions renders a taller card than one crossed once, so a single
   * height sample cannot place the finger. Ignored until every row has
   * reported, which is when the uniform sample is the better guess.
   */
  rowHeights?: readonly number[];
}

/**
 * True when every index below `rowCount` holds a positive height. Each index is
 * tested, because a sparse array (a row measured out of order) has holes that
 * `every` skips.
 */
function allRowsMeasured(rowHeights: readonly number[], rowCount: number): boolean {
  for (let i = 0; i < rowCount; i++) {
    const height = rowHeights[i];
    if (height === undefined || !(height > 0)) return false;
  }
  return true;
}

/**
 * Map a finger window-Y to a row index, or `null` if the finger is outside
 * the list. Zones are `[firstRowTopY + N*rowHeight, firstRowTopY + (N+1)*rowHeight)`
 * so a tap anywhere within a row's visible frame - top, middle, or bottom -
 * resolves to that row.
 */
export function findRowIndexAtPageY(params: ScrubHitTestParams): number | null {
  const { pageY, firstRowTopY, rowHeight, scrollOffset, rowCount, rowHeights } = params;
  if (rowHeight <= 0 || rowCount <= 0) return null;
  const relY = pageY - firstRowTopY + scrollOffset;
  if (relY < 0) return null;

  if (rowHeights?.length === rowCount && allRowsMeasured(rowHeights, rowCount)) {
    let top = 0;
    for (let i = 0; i < rowCount; i++) {
      const bottom = top + rowHeights[i];
      if (relY < bottom) return i;
      top = bottom;
    }
    return null;
  }

  const idx = Math.floor(relY / rowHeight);
  if (idx >= rowCount) return null;
  return idx;
}
