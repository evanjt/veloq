/**
 * The strength activity hero's height and how far it collapses as a page scrolls.
 *
 * The transparent header draws over the figures' top margin, so the hero pads its top only by what
 * the header covers beyond that margin. Under the figures sit the role key row, then the title row,
 * each taking its own height. The hero is drawn at `restHeight` at the top of the page and shrinks
 * one dp per dp of scroll until it is gone, `collapseRange` dp later.
 */
import { BODY_INTRINSIC_H } from './bodyScale';

/** The figures' scale in the hero. */
export const STRENGTH_HERO_SCALE = 0.5;

/** How much of the header the figures' own top margin absorbs. */
const STRENGTH_HERO_HEADER_OVERLAP = 48;

/** The role key row under the figures, the Primary and Secondary key on one line. */
export const STRENGTH_HERO_KEY_ROW = 32;

/** The title row under the key row: one line of name beside the session's figures. */
export const STRENGTH_HERO_TITLE_ROW = 24;

interface StrengthHeroLayoutInput {
  windowHeight: number;
  headerBottom: number;
  scale: number;
}

interface StrengthHeroLayout {
  /** Padding above the figures. */
  topPadding: number;
  /** The hero's height at the top of the page. */
  restHeight: number;
  /** The scroll distance over which the hero collapses to nothing. */
  collapseRange: number;
}

export function strengthHeroLayout({
  windowHeight,
  headerBottom,
  scale,
}: StrengthHeroLayoutInput): StrengthHeroLayout {
  const topPadding = Math.max(0, headerBottom - STRENGTH_HERO_HEADER_OVERLAP);
  const restHeight =
    topPadding + BODY_INTRINSIC_H * scale + STRENGTH_HERO_KEY_ROW + STRENGTH_HERO_TITLE_ROW;
  // A page shorter than the hero would never reach the end of the range.
  const collapseRange = Math.min(restHeight, Math.max(0, windowHeight));
  return { topPadding, restHeight, collapseRange };
}
