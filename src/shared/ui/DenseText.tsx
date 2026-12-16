/**
 * The cap on text on a surface that cannot reflow, drawn through `Txt dense`.
 *
 * The app honours the system text size everywhere and that is the right
 * default, so this is not a way to switch font scaling off. It is a stated
 * limit on the few surfaces where a doubled size overlaps or clips instead of
 * reflowing: a grid laid out in fixed columns, a chart axis, a tab label.
 * WCAG 1.4.4 asks for 200 per cent without loss of function, and those
 * surfaces stop growing at 130 per cent instead. That is the one known gap
 * against it, and it is stated rather than claimed away. Past the cap the
 * surfaces reflow through `useLargeText` rather than clip: a grid drops
 * columns, down to one. Everything that can take 200 per cent keeps it,
 * uncapped.
 */

/** How far a dense surface stretches before its layout stops holding. */
export const DENSE_TEXT_SCALE = 1.3;

/**
 * The smallest a fit-to-width heading on a dense surface shrinks to, as a
 * `minimumFontScale`. Past the cap the heading is drawn at `DENSE_TEXT_SCALE`
 * times its size, so this is the ratio that brings it back to its size at the
 * default text scale. A heading never shrinks below that size to fit a column.
 */
export const DENSE_HEADING_MIN_FONT_SCALE = 1 / DENSE_TEXT_SCALE;

/**
 * A box on a dense surface sized from the text it holds: `ems` of the role's
 * font size, at the cap. A fixed column read off a literal fits the default
 * text size only, and clips the moment the system size goes up.
 */
export function denseExtent(fontSize: number, ems: number): number {
  return Math.ceil(fontSize * ems * DENSE_TEXT_SCALE);
}
