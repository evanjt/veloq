/**
 * The drag rule of a sheet laid inside a screen: it follows the finger between two stops and
 * settles on one when the finger lifts. A fast flick decides by its direction, otherwise the
 * drag must travel further than the threshold, up to open and down to close. These run on the
 * UI thread.
 */

import { SCRUB_LEAD } from '@/shared/charts/scrubPanDecision';

const DRAG_THRESHOLD = 24;
const FLING_VELOCITY = 500;

export function inScreenSheetExpandedAfterDrag(
  expanded: boolean,
  translationY: number,
  velocityY: number
): boolean {
  'worklet';
  if (Math.abs(velocityY) >= FLING_VELOCITY) return velocityY < 0;
  if (translationY < -DRAG_THRESHOLD) return true;
  if (translationY > DRAG_THRESHOLD) return false;
  return expanded;
}

/** The height while a finger drags the sheet from `startHeight`, held between the two stops. */
export function inScreenSheetDragHeight(
  startHeight: number,
  translationY: number,
  lowered: number,
  raised: number
): number {
  'worklet';
  return Math.min(raised, Math.max(lowered, startHeight - translationY));
}

/** The height the sheet settles on when the finger lifts. */
export function inScreenSheetSettleHeight(
  expanded: boolean,
  translationY: number,
  velocityY: number,
  lowered: number,
  raised: number
): number {
  'worklet';
  return inScreenSheetExpandedAfterDrag(expanded, translationY, velocityY) ? raised : lowered;
}

interface SheetDragInput {
  /** Travel since the touch began. */
  translationX: number;
  translationY: number;
  slop: number;
}

/**
 * Whether a drag moves the sheet. It takes any drag that has travelled past the slop vertically
 * and that a chart scrub would not claim, so a slanted drag from a chart row moves the sheet.
 * A drag the scrub claims, sideways by more than `SCRUB_LEAD` per point of vertical travel, is
 * left to it. Before either travel passes the slop it waits.
 */
export function inScreenSheetDragDecision({
  translationX,
  translationY,
  slop,
}: SheetDragInput): 'activate' | 'fail' | 'wait' {
  'worklet';
  const dx = Math.abs(translationX);
  const dy = Math.abs(translationY);
  if (dx > SCRUB_LEAD * dy && dx > slop) return 'fail';
  if (dy > slop) return 'activate';
  return 'wait';
}
