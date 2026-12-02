import { controlHeight, spacing } from '@/theme';

/**
 * Where the Map tab's filter sheet settles after a drag on its handle. A fast
 * flick decides by its direction; otherwise the drag must travel further than
 * the threshold, up to open and down to close.
 */
const DRAG_THRESHOLD = 24;
const FLING_VELOCITY = 500;

export function filterSheetExpandedAfterDrag(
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

/**
 * The sheet's height while a finger drags it from `startHeight`: it follows the
 * finger and stops at the lowered and raised heights.
 */
export function filterSheetDragHeight(
  startHeight: number,
  translationY: number,
  lowered: number,
  raised: number
): number {
  'worklet';
  return Math.min(raised, Math.max(lowered, startHeight - translationY));
}

/**
 * The height the sheet settles on when the finger lifts, the stop
 * `filterSheetExpandedAfterDrag` picks.
 */
export function filterSheetSettleHeight(
  expanded: boolean,
  translationY: number,
  velocityY: number,
  lowered: number,
  raised: number
): number {
  'worklet';
  return filterSheetExpandedAfterDrag(expanded, translationY, velocityY) ? raised : lowered;
}

/**
 * The sheet's two stops. Lowered it shows `loweredHeight`, the handle and the rows
 * under it; raised it adds the `raisedRows` under those, up to `maxHeight`, past
 * which its filters scroll.
 */
export function filterSheetStops(
  loweredHeight: number,
  raisedRows: number,
  maxHeight: number | undefined
): { lowered: number; raised: number } {
  const bound = maxHeight ?? Infinity;
  return {
    lowered: Math.min(loweredHeight, bound),
    raised: Math.min(loweredHeight + raisedRows, bound),
  };
}

/**
 * Distance from the screen's top edge to the foot of the map's top controls, the
 * style toggle that leads the control column.
 */
export function mapTopControlsBottom(insetTop: number): number {
  return insetTop + spacing.smPlus + controlHeight.button + spacing.sm;
}

/**
 * The map's control column: 3D, compass, locate and the layers control, stacked with this gap
 * between them. The layers control shows only when the map has a layer, so the column is three
 * controls without it; the sheet's cap is set for all four.
 */
const MAP_CONTROL_COLUMN_CONTROLS = 4;
export const MAP_CONTROL_COLUMN_GAP = spacing.sm;

/**
 * Distance from the screen's top edge to the foot of the map's control column, the last of the
 * controls it stacks under the style toggle. The raised sheet must stay below it.
 */
export function mapControlColumnBottom(insetTop: number): number {
  return (
    mapTopControlsBottom(insetTop) +
    MAP_CONTROL_COLUMN_CONTROLS * controlHeight.button +
    (MAP_CONTROL_COLUMN_CONTROLS - 1) * MAP_CONTROL_COLUMN_GAP
  );
}

/**
 * Tallest the filter sheet may grow on a screen `screenHeight` tall: the space between the foot
 * of the control column and the keyboard, past which its filters scroll. The keyboard lifts the
 * sheet by its height, so the cap drops by the same amount and the search field stays above it.
 * Nothing is bounded before the screen is measured.
 */
export function filterSheetMaxHeight(
  screenHeight: number,
  insetTop: number,
  keyboardHeight: number
): number | undefined {
  if (screenHeight <= 0) return undefined;
  return Math.max(0, screenHeight - mapControlColumnBottom(insetTop) - Math.max(0, keyboardHeight));
}

/**
 * Whether a drag on the filter list moves the sheet rather than scrolling the list. Only a
 * downward drag at the very top of the list takes it, because the list does not bounce and
 * nothing above it would otherwise answer the finger.
 */
export function filterSheetBodyTakesDrag(scrollOffset: number, translationY: number): boolean {
  'worklet';
  return scrollOffset <= 0 && translationY > 0;
}

/**
 * Where a map popup's bottom edge sits. `clearance` is what the host draws over the
 * foot of the map as measured, the filter sheet and the credit on its edge, so
 * the popup clears it at any height the sheet reaches. With nothing reported it
 * still clears the home indicator.
 */
export function popupBottom(clearance: number, insetBottom: number): number {
  return Math.max(clearance, insetBottom) + spacing.sm;
}

/**
 * Tallest a popup may grow on a map `mapHeight` tall with its bottom edge at `floor`: the
 * space under the top controls, past which its body scrolls. Nothing is bounded before the
 * map is measured.
 */
export function popupMaxHeight(
  mapHeight: number,
  floor: number,
  insetTop: number
): number | undefined {
  if (mapHeight <= 0) return undefined;
  return Math.max(0, mapHeight - floor - mapTopControlsBottom(insetTop));
}

/**
 * How far the filter sheet reaches past the bottom clearance, the cover the bottom pill stack
 * rises over. The sheet's padding already holds the clearance, so only what reaches above it
 * counts. The credit line is inside the sheet, so the sheet's height is the whole cover. A sheet
 * not laid out yet covers nothing.
 */
export function filterSheetFootCover(sheetHeight: number, clearance: number): number {
  if (sheetHeight <= 0) return 0;
  return Math.max(0, sheetHeight - clearance);
}
