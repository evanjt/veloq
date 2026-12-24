import { area, curveLinear, curveMonotoneX, line } from 'd3-shape';

import type { XY } from './svgPath';

/**
 * How a series is drawn between its samples. Monotone passes through every
 * sample and never overshoots the two a piece joins, and it never runs back in
 * x on unevenly spaced samples. Linear joins the samples with straight pieces.
 */
export type CurveKind = 'monotone' | 'linear';

/** The curve a chart draws when it names none. */
export const DEFAULT_CURVE: CurveKind = 'monotone';

const CURVES = {
  monotone: curveMonotoneX,
  linear: curveLinear,
} as const;

/** Open curve through pixel points as an SVG path, null when there is nothing to draw. */
export function curveLineSvg(
  points: readonly XY[],
  curve: CurveKind = DEFAULT_CURVE
): string | null {
  if (points.length < 2) return null;
  return (
    line<XY>()
      .x((p) => p.x)
      .y((p) => p.y)
      .curve(CURVES[curve])(points as XY[]) ?? null
  );
}

/** Closed area between the curve and the horizontal pixel line `y0`. */
export function curveAreaSvg(
  points: readonly XY[],
  y0: number,
  curve: CurveKind = DEFAULT_CURVE
): string | null {
  if (points.length < 2) return null;
  return (
    area<XY>()
      .x((p) => p.x)
      .y0(() => y0)
      .y1((p) => p.y)
      .curve(CURVES[curve])(points as XY[]) ?? null
  );
}
