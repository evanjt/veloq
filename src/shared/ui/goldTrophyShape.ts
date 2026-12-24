/**
 * The gold trophy's drawing, apart from the component that animates it, so a map page can draw
 * the same trophy: the `trophy` glyph's outline, the star, where the stars sit and the band's
 * proportions.
 */

/**
 * The `trophy` glyph's outline from the icon font the app ships, flipped upright into a 426 unit
 * box. The cup's two handle holes are inner subpaths, filled even-odd.
 */
export const TROPHY_PATH =
  'M341 0Q326 0 312 13.5Q298 27 298 42H128Q128 27 114 13.5Q100 0 85 0H0V192Q0 208 13 221Q26 234 42 234H89Q96 270 119 291Q145 315 192 320V364Q170 367 155 378Q143 386 136 399Q131 408 129 418L128 426H298L297 418Q295 408 290 399Q283 386 271 378Q256 367 234 364V320Q281 315 307 291Q330 270 337 234H384Q400 234 413 221Q426 208 426 192V0ZM85 192H42V42H85ZM384 192H341V42H384Z';
export const TROPHY_BOX = 426;

/** A four-point star of radius 1 about the origin. */
export const SPARKLE_PATH = 'M0 -1Q0.12 -0.12 1 0Q0.12 0.12 0 1Q-0.12 0.12 -1 0Q-0.12 -0.12 0 -1Z';

/** Where each sparkle sits on the rim, in box units, how large, and when in a pass it peaks. */
export const SPARKLES = [
  { x: 40, y: 400, radius: 62, start: 0 },
  { x: 396, y: 330, radius: 50, start: 0.25 },
  { x: 300, y: 20, radius: 44, start: 0.5 },
] as const;

/** How much of a pass one sparkle takes. */
export const SPARKLE_SPAN = 0.5;

/** The sweeping band's width and drop, in box units. */
export const BAND_WIDTH = TROPHY_BOX * 0.5;
export const BAND_DROP = TROPHY_BOX * 0.4;

/** The sparkle's scale and fade at a point in a pass: nothing at either end, full midway. */
export function sparkleLevel(progress: number, start: number): number {
  'worklet';
  const local = Math.min(1, Math.max(0, (progress - start) / SPARKLE_SPAN));
  return Math.sin(Math.PI * local);
}
