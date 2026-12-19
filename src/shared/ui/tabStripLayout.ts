interface TabStripLayout {
  /** Whether the strip scrolls because a tab needs more than its equal share. */
  scrolls: boolean;
  /** Factor every label is drawn at, 1 unless the strip shrinks its labels to fit. */
  labelScale: number;
  /** Width of each tab. */
  widths: number[];
  /** Left edge of each tab within the strip's content. */
  offsets: number[];
  contentWidth: number;
}

function cumulative(widths: number[]): number[] {
  let x = 0;
  return widths.map((w) => {
    const offset = x;
    x += w;
    return offset;
  });
}

/**
 * The width each tab needs, given the content width measured for each tab so
 * far. A tab with no measurement yet needs 0, which `layoutTabStrip` reads as
 * unmeasured; a measured tab needs its content plus `padding` either side.
 */
export function neededTabWidths(
  contentWidths: readonly number[],
  count: number,
  padding: number
): number[] {
  return Array.from({ length: count }, (_, i) => {
    const content = contentWidths[i];
    return content === undefined ? 0 : content + padding * 2;
  });
}

/**
 * Lay out a strip of tabs from the width each needs for its icon, label and
 * badge, as `neededTabWidths` gives them, in `available` width. In order:
 * - every tab fits its equal share: equal tabs;
 * - one does not but all fit together: each tab keeps its need and takes an
 *   equal part of what is left, so the strip fills the row;
 * - together they do not fit: every label shrinks by one factor, down to
 *   `minLabelScale`, and the tabs fill the row;
 * - past that floor: content-sized tabs in a scrolling strip, labels at full size.
 * `padding` is the space either side of a tab's content, which does not shrink.
 * Needs are rounded up to whole device pixels at `pixelRatio`. Until every tab
 * has a width the strip is the equal one, so a partly measured row never lays
 * out as a scrolling strip.
 */
export function layoutTabStrip(
  needed: number[],
  available: number,
  padding = 0,
  minLabelScale = 1,
  pixelRatio = 1
): TabStripLayout {
  const count = needed.length;
  const share = count > 0 ? available / count : 0;
  const measured = count > 0 && needed.every((w) => w > 0);
  const equal = (): TabStripLayout =>
    finish(
      false,
      1,
      needed.map(() => share)
    );
  if (!measured) return equal();

  const rounded = needed.map((w) => Math.ceil(w * pixelRatio - 1e-9) / pixelRatio);
  if (rounded.every((w) => w <= share)) return equal();

  const total = rounded.reduce((sum, w) => sum + w, 0);
  if (total <= available) {
    const extra = (available - total) / count;
    return finish(
      false,
      1,
      rounded.map((w) => w + extra)
    );
  }

  const chrome = padding * 2 * count;
  const content = total - chrome;
  const scale = content > 0 ? Math.floor(((available - chrome) / content) * 1000) / 1000 : 0;
  if (scale < minLabelScale) return finish(true, 1, rounded);
  const shrunk = rounded.map((w) => (w - padding * 2) * scale + padding * 2);
  return finish(false, scale, shrunk);
}

function finish(scrolls: boolean, labelScale: number, widths: number[]): TabStripLayout {
  return {
    scrolls,
    labelScale,
    widths,
    offsets: cumulative(widths),
    contentWidth: widths.reduce((sum, w) => sum + w, 0),
  };
}

/** The scroll offset that centres a tab in the viewport, clamped to the content. */
export function scrollOffsetToShow(
  offset: number,
  width: number,
  viewportWidth: number,
  contentWidth: number
): number {
  const centred = offset + width / 2 - viewportWidth / 2;
  return Math.max(0, Math.min(centred, contentWidth - viewportWidth));
}
