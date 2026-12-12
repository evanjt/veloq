/** Which ends of a horizontal chip scroller have more content beyond them. */
interface ChipRowFades {
  start: boolean;
  end: boolean;
}

/** Sub-pixel slack, so a scroller resting on its end reads as at the end. */
const END_TOLERANCE = 1;

/**
 * An edge fade shows only while the content overflows the viewport: at the
 * start once scrolled away from it, at the end until the scroller reaches it.
 * Before the row is measured, nothing overflows.
 */
export function chipRowFades(input: {
  contentWidth: number;
  viewportWidth: number;
  offset: number;
}): ChipRowFades {
  const { contentWidth, viewportWidth, offset } = input;
  const overflow = contentWidth - viewportWidth;
  if (viewportWidth <= 0 || overflow <= END_TOLERANCE) return { start: false, end: false };
  return {
    start: offset > END_TOLERANCE,
    end: offset < overflow - END_TOLERANCE,
  };
}
