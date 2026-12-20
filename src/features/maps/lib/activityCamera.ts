import { spacing } from '@/theme';

/** Room left around a fitted track, in pixels: the 2D activity map and every 3D surface. */
export const TRACK_FIT_PADDING = spacing.xxl;

/** Share of each axis a fit always keeps to draw in, however much of the map is covered. */
const MIN_VISIBLE_SHARE = 1 / 3;

/** Below this share of an axis left uncovered, the covers themselves are scaled down. */
const MIN_UNCOVERED_SHARE = 1 / 5;

/** Padding for a fit, in pixels, one value per edge. */
export interface MapEdgeInset {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

interface VisibleMapInsetInput {
  /** The map's size, in pixels. */
  width: number;
  height: number;
  /** Height covered at the top, such as the header drawn over the map. */
  coveredTop?: number | undefined;
  /** Height covered at the bottom, such as the hero's name and stats or a sheet. */
  coveredBottom?: number | undefined;
  /** Width covered at the left, such as a side panel docked there. */
  coveredLeft?: number | undefined;
  /** Width covered at the right, such as the control column. */
  coveredRight?: number | undefined;
  /** Room left between the fitted geometry and the visible part's edge. */
  margin?: number | undefined;
}

function axisInset(size: number, coverStart: number, coverEnd: number, margin: number) {
  const total = Math.max(0, size);
  let start = Math.max(0, coverStart);
  let end = Math.max(0, coverEnd);
  const uncovered = total - start - end;
  if (uncovered < total * MIN_UNCOVERED_SHARE) {
    // Almost nothing is uncovered: the covers give way, down to the share a fit always keeps.
    const coverLimit = total * (1 - MIN_VISIBLE_SHARE);
    const scale = start + end > coverLimit ? coverLimit / (start + end) : 1;
    start *= scale;
    end *= scale;
    return [Math.round(start), Math.round(end)] as const;
  }
  // The margins give way first, so the fit never draws under a cover that is still on the map.
  const marginRoom = Math.max(0, uncovered - total * MIN_VISIBLE_SHARE);
  const keptMargin = Math.min(margin, marginRoom / 2);
  return [Math.round(start + keptMargin), Math.round(end + keptMargin)] as const;
}

/**
 * The per-edge padding that fits geometry into the part of a map nothing covers. Each edge is what
 * covers it plus the margin. When the covers and margins on one axis would leave less than a third
 * of it, the margins shrink first and the covers stay whole. Only when the covers leave under a
 * fifth of the axis do they shrink too, in proportion, so the fit keeps room to draw and still
 * favours the side that is covered more.
 */
export function visibleMapInset({
  width,
  height,
  coveredTop = 0,
  coveredBottom = 0,
  coveredLeft = 0,
  coveredRight = 0,
  margin = TRACK_FIT_PADDING,
}: VisibleMapInsetInput): MapEdgeInset {
  const [top, bottom] = axisInset(height, coveredTop, coveredBottom, margin);
  const [left, right] = axisInset(width, coveredLeft, coveredRight, margin);
  return { top, right, bottom, left };
}

interface FitInsetOptionsInput {
  /** The map's size, in pixels. */
  width: number;
  height: number;
  /** Height of the status bar, where the route may be drawn between the header's buttons. */
  statusBarTop: number;
  /** Bottom edge of the lowest control: the key and the control column drawn under the header. */
  controlsBottom: number;
  /** Width the back button and the key cover at the left of the header strip. */
  sideLeft: number;
  /** Width the menu and the control column cover at the right of the header strip. */
  sideRight: number;
  coveredBottom?: number | undefined;
  coveredLeft?: number | undefined;
  coveredRight?: number | undefined;
  margin?: number | undefined;
}

/**
 * The two clear rectangles an automatic fit may use, as insets: the one below the controls at full
 * width, and the one between the side controls up to the status bar. Neither meets a control. The
 * first is listed first, so it wins a tie.
 */
export function fitInsetOptions({
  width,
  height,
  statusBarTop,
  controlsBottom,
  sideLeft,
  sideRight,
  coveredBottom,
  coveredLeft = 0,
  coveredRight = 0,
  margin,
}: FitInsetOptionsInput): [MapEdgeInset, MapEdgeInset] {
  return [
    visibleMapInset({
      width,
      height,
      coveredTop: controlsBottom,
      coveredBottom,
      coveredLeft,
      coveredRight,
      margin,
    }),
    visibleMapInset({
      width,
      height,
      coveredTop: statusBarTop,
      coveredBottom,
      coveredLeft: coveredLeft + sideLeft,
      coveredRight: coveredRight + sideRight,
      margin,
    }),
  ];
}
