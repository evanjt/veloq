import { startsInBackSwipeEdge } from '@/shared/ui/backSwipeEdge';

/**
 * Travel, in points, before a chart scrub decides a pan. Below the tab pager's
 * activation offset, so a chart inside the pager takes a horizontal move first.
 */
export const SCRUB_SLOP = 8;

/**
 * Points of sideways travel a scrub needs per point of vertical travel before
 * it claims a move. A move that leads by less is a slant, and a slanted drag
 * belongs to the page it sits in, so it scrolls or moves that page.
 */
export const SCRUB_LEAD = 2;

type ScrubPanDecision = 'activate' | 'fail' | 'wait';

interface ScrubPanInput {
  /** Where the touch began, in window coordinates. */
  startX: number;
  /** Travel since the touch began. */
  translationX: number;
  translationY: number;
  screenWidth: number;
  isRTL: boolean;
  slop: number;
}

/**
 * Whether a chart scrub takes a pan. A scrub starts on a sideways move with no
 * hold, once it leads its vertical travel by `SCRUB_LEAD`, and fails on a move
 * whose vertical travel is at least its sideways travel, so the page still
 * scrolls or moves. Between those, it waits. A touch in the leading-edge strip
 * is left to the system back swipe.
 */
export function scrubPanDecision({
  startX,
  translationX,
  translationY,
  screenWidth,
  isRTL,
  slop,
}: ScrubPanInput): ScrubPanDecision {
  'worklet';
  if (startsInBackSwipeEdge(startX, screenWidth, isRTL)) return 'fail';
  const dx = Math.abs(translationX);
  const dy = Math.abs(translationY);
  if (dx <= slop && dy <= slop) return 'wait';
  if (dy >= dx) return 'fail';
  return dx > SCRUB_LEAD * dy ? 'activate' : 'wait';
}
