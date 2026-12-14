import { controlHeight, minTapTarget, slopToMinTapTarget, spacing, typography } from '@/theme';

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

export const SHEET_HANDLE_HEIGHT = spacing.xs;
export const SHEET_HANDLE_ROW_PADDING = spacing.sm;
export const SHEET_HANDLE_ROW_HEIGHT = SHEET_HANDLE_HEIGHT + 2 * SHEET_HANDLE_ROW_PADDING;
/** The foot line's space above its text. */
export const SHEET_FOOT_PADDING_TOP = spacing.xs;
/** The foot line is drawn one caption line tall. Its tap target reaches the minimum by hit slop. */
export const SHEET_FOOT_ROW_HEIGHT = typography.caption.lineHeight;
export const SHEET_FOOT_SLOP = slopToMinTapTarget(SHEET_FOOT_ROW_HEIGHT);
/** The sport chip row's height: a tap target tall, the period button inside it. */
const SHEET_CHIP_ROW_HEIGHT = minTapTarget;
/** The credit line: one caption line with its own vertical padding. */
const SHEET_CREDIT_HEIGHT = typography.caption.lineHeight + 2 * spacing.xxs;

/**
 * The lowered sheet's height at the default font for a screen whose bottom clearance is
 * `bottomClearance`: the handle row, the credit on one line, the chip row, the foot line and the
 * padding under it. The screen measures the real rows, this is what they come to without scaling.
 */
export function filterSheetDefaultLoweredHeight(bottomClearance: number): number {
  return (
    SHEET_HANDLE_ROW_HEIGHT +
    SHEET_CREDIT_HEIGHT +
    SHEET_CHIP_ROW_HEIGHT +
    SHEET_FOOT_PADDING_TOP +
    SHEET_FOOT_ROW_HEIGHT +
    filterSheetPadding(bottomClearance, 0)
  );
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
 * sheet by its height, so the cap drops by the same amount, and the sheet stays under the column
 * with the keyboard up too. Nothing is bounded before the screen is measured.
 */
export function filterSheetMaxHeight(
  screenHeight: number,
  insetTop: number,
  keyboardLift: number
): number | undefined {
  if (screenHeight <= 0) return undefined;
  const lift = Math.max(0, keyboardLift);
  return Math.max(0, screenHeight - mapControlColumnBottom(insetTop) - lift);
}

/**
 * How far the keyboard lifts the sheet: from the screen's foot to the keyboard's top. The app
 * draws edge to edge, so neither platform resizes the window for the keyboard. Android reports
 * the keyboard less the navigation bar under it, so that inset is added back there. iOS counts
 * the home indicator in the keyboard already.
 */
export function filterSheetKeyboardLift(
  platform: string,
  keyboardHeight: number,
  insetBottom: number
): number {
  if (keyboardHeight <= 0) return 0;
  return platform === 'android' ? keyboardHeight + Math.max(0, insetBottom) : keyboardHeight;
}

/**
 * Padding under the sheet's rows. It clears the tab bar and the home indicator, which the
 * keyboard covers while it is up, so then the rows keep only their own margin.
 */
export function filterSheetPadding(bottomClearance: number, keyboardLift: number): number {
  return keyboardLift > 0 ? spacing.sm : bottomClearance + spacing.sm;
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
