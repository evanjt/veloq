import React, { useMemo } from 'react';
import { StyleSheet } from 'react-native';
import {
  Circle,
  DashPathEffect,
  Group,
  Line as SkiaLine,
  PaintStyle,
  Path,
  Rect,
  RoundedRect,
  Skia,
  StrokeCap,
  StrokeJoin,
  vec,
  type SkCanvas,
  type SkPaint,
} from '@shopify/react-native-skia';
import { Canvas } from '@/shared/ui/SkiaCanvas';

import {
  BAND_OPACITY,
  DOT_RADIUS,
  LINE_CAP,
  LINE_JOIN,
  MARK_KEY_SIZE,
  RECORD_RING_RADIUS,
  REFERENCE_DASH,
  RETICLE_KEY_SCALE,
  SELECTION_RING_RADIUS,
  barRadiusFor,
  chartStroke,
  dotDisks,
  reticleTicks,
  staircasePoints,
  TRIANGLE_SIZE,
  triangleSvg,
} from './chartMarks';
import { polylineSvgPath, type XY } from './svgPath';
import { useChartColors } from './useChartColors';

interface DotProps {
  x: number;
  y: number;
  color: string;
  opacity?: number;
}

/** An 8px dot in a 2px ring of the surface, inside a Skia canvas. */
export function ChartDot({ x, y, color, opacity = 1 }: DotProps) {
  const { surface } = useChartColors();
  const { ring, fill } = dotDisks();
  return (
    <>
      <Circle cx={x} cy={y} r={ring} color={surface} opacity={opacity} />
      <Circle cx={x} cy={y} r={fill} color={color} opacity={opacity} />
    </>
  );
}

interface ScrubDotProps {
  /** The scrubbed sample's point on this line, none when nothing is scrubbed or it has no value. */
  at: XY | null | undefined;
  color: string;
}

/** The dot every line draws at the scrubbed sample, nothing when no sample is scrubbed. */
export function ScrubDot({ at, color }: ScrubDotProps) {
  return at ? <ChartDot x={at.x} y={at.y} color={color} /> : null;
}

interface BarProps {
  /** The bar's centre. */
  x: number;
  /** Its two ends in pixels, in either order. */
  from: number;
  to: number;
  width: number;
  color: string;
  opacity?: number;
  /** A total still accruing, drawn in outline. */
  outline?: boolean;
}

/** One bar with rounded ends, its width from `barWidthFor`, inside a Skia canvas. */
export function ChartBar({ x, from, to, width, color, opacity = 1, outline = false }: BarProps) {
  const top = Math.min(from, to);
  const height = Math.abs(to - from);
  return (
    <RoundedRect
      x={x - width / 2}
      y={top}
      width={width}
      height={height}
      r={Math.min(barRadiusFor(width), height / 2)}
      color={color}
      opacity={opacity}
      {...(outline ? { style: 'stroke' as const, strokeWidth: chartStroke.ring } : {})}
    />
  );
}

interface BandProps {
  /** Its two edges in pixels, in either order. */
  from: number;
  to: number;
  top: number;
  bottom: number;
}

/**
 * A span of the x axis shaded the full height of the plot, behind the series,
 * in the muted chart colour: the window a claim was read over.
 */
export function ChartBand({ from, to, top, bottom }: BandProps) {
  const { muted } = useChartColors();
  return (
    <Rect
      x={Math.min(from, to)}
      y={top}
      width={Math.abs(to - from)}
      height={bottom - top}
      color={muted}
      opacity={BAND_OPACITY}
    />
  );
}

/** The reticle: four short ink ticks round a point, which always means this activity. */
export function ReticleMark({ x, y, inner, tick }: XY & { inner?: number; tick?: number }) {
  const { ink } = useChartColors();
  return (
    <>
      {reticleTicks({ x, y }, inner, tick).map(({ from, to }, i) => (
        <SkiaLine
          key={i}
          p1={vec(from.x, from.y)}
          p2={vec(to.x, to.y)}
          color={ink}
          strokeWidth={chartStroke.ring}
          strokeCap={LINE_CAP}
        />
      ))}
    </>
  );
}

/** A gold ring round a point, which always means the record. */
export function RecordRing({ x, y }: XY) {
  const { achievement } = useChartColors();
  return (
    <Circle
      cx={x}
      cy={y}
      r={RECORD_RING_RADIUS}
      color={achievement}
      style="stroke"
      strokeWidth={chartStroke.ring}
    />
  );
}

/** The ring round a selected point, in the focus colour, outside every other mark. */
export function SelectionRing({ x, y }: XY) {
  const { focus } = useChartColors();
  return (
    <Circle
      cx={x}
      cy={y}
      r={SELECTION_RING_RADIUS}
      color={focus}
      style="stroke"
      strokeWidth={chartStroke.ring}
    />
  );
}

interface StaircaseProps {
  /** Each record in the progression, oldest first. */
  steps: readonly XY[];
  /** The record already held where the plot opens, its level carried in from this point. */
  carriedIn?: XY | undefined;
  /** Carries the newest record to this x in a dashed line. */
  rightEdge?: number | undefined;
}

/**
 * The record's progression: a gold staircase with a gold dot at each record,
 * a level carried in undotted from a record set before the plot opens, and the
 * current record carried on dashed to the right edge.
 */
export function RecordStaircase({ steps, carriedIn, rightEdge }: StaircaseProps) {
  const { achievement } = useChartColors();
  const path = useMemo(() => {
    const d = polylineSvgPath(staircasePoints(carriedIn ? [carriedIn, ...steps] : steps));
    return d ? Skia.Path.MakeFromSVGString(d) : null;
  }, [steps, carriedIn]);
  const current = steps.at(-1) ?? carriedIn;
  return (
    <>
      {path ? (
        <Path
          path={path}
          style="stroke"
          color={achievement}
          strokeWidth={chartStroke.series}
          strokeJoin={LINE_JOIN}
          strokeCap={LINE_CAP}
        />
      ) : null}
      {current && rightEdge !== undefined && rightEdge > current.x ? (
        <SkiaLine
          p1={vec(current.x, current.y)}
          p2={vec(rightEdge, current.y)}
          color={achievement}
          strokeWidth={chartStroke.reference}
        >
          <DashPathEffect intervals={REFERENCE_DASH} />
        </SkiaLine>
      ) : null}
      {steps.map((step, i) => (
        <ChartDot key={i} x={step.x} y={step.y} color={achievement} />
      ))}
    </>
  );
}

/** An attempt past the axis range: a triangle at the plot's edge, pointing the way it lies. */
export function EdgeTriangleMark({
  x,
  y,
  color,
  pointing,
  opacity = 1,
}: DotProps & { pointing: 'up' | 'down' }) {
  const path = useMemo(
    () => Skia.Path.MakeFromSVGString(triangleSvg({ x, y }, pointing)),
    [x, y, pointing]
  );
  return path ? <Path path={path} style="fill" color={color} opacity={opacity} /> : null;
}

/** The marks a legend can key. */
export type ChartMarkKeyKind = 'dot' | 'hollow' | 'record' | 'reticle' | 'line' | 'dashedLine';

/** A hollow dot, the size of a filled one: an attempt drawn but not counted. */
export function HollowDot({ x, y, color }: DotProps) {
  return (
    <Circle
      cx={x}
      cy={y}
      r={DOT_RADIUS - chartStroke.ring / 2}
      color={color}
      style="stroke"
      strokeWidth={chartStroke.ring}
    />
  );
}

/**
 * One chart mark as a key beside its legend words, drawn by the same component
 * the plot draws it with, in a canvas of its own.
 */
export function ChartMarkKey({
  mark,
  color,
  testID,
}: {
  mark: ChartMarkKeyKind;
  /** The dot's or the line's colour. The record and the reticle take their own. */
  color?: string;
  testID?: string;
}) {
  const c = MARK_KEY_SIZE / 2;
  return (
    <Canvas style={styles.markKey} testID={testID}>
      {mark === 'dot' && color ? <ChartDot x={c} y={c} color={color} /> : null}
      {mark === 'hollow' && color ? <HollowDot x={c} y={c} color={color} /> : null}
      {mark === 'record' ? <RecordRing x={c} y={c} /> : null}
      {mark === 'reticle' ? (
        <Group transform={[{ scale: RETICLE_KEY_SCALE }]} origin={vec(c, c)}>
          <ReticleMark x={c} y={c} />
        </Group>
      ) : null}
      {mark === 'line' && color ? (
        <SkiaLine
          p1={vec(0, c)}
          p2={vec(MARK_KEY_SIZE, c)}
          color={color}
          strokeWidth={chartStroke.series}
          strokeCap={LINE_CAP}
        />
      ) : null}
      {mark === 'dashedLine' && color ? (
        <SkiaLine
          p1={vec(0, c)}
          p2={vec(MARK_KEY_SIZE, c)}
          color={color}
          strokeWidth={chartStroke.series}
        >
          <DashPathEffect intervals={REFERENCE_DASH} />
        </SkiaLine>
      ) : null}
    </Canvas>
  );
}

/** The eFTP mark: an 8px triangle in a 2px ring of the surface. */
export function TriangleMark({ x, y, color }: DotProps) {
  const { surface } = useChartColors();
  const path = useMemo(() => Skia.Path.MakeFromSVGString(triangleSvg({ x, y })), [x, y]);
  if (!path) return null;
  return (
    <>
      <Path
        path={path}
        style="stroke"
        color={surface}
        strokeWidth={2 * chartStroke.ring}
        strokeJoin={LINE_JOIN}
      />
      <Path path={path} style="fill" color={color} />
    </>
  );
}

/**
 * The triangle mark as a key beside its legend words, in a canvas of its own
 * size. It sits on the card rather than over a line, so it takes no ring.
 */
export function TriangleKey({ color, testID }: { color: string; testID?: string }) {
  const path = useMemo(
    () => Skia.Path.MakeFromSVGString(triangleSvg({ x: TRIANGLE_SIZE / 2, y: TRIANGLE_SIZE / 2 })),
    []
  );
  return (
    <Canvas style={styles.triangleKey} testID={testID}>
      {path ? <Path path={path} style="fill" color={color} /> : null}
    </Canvas>
  );
}

/**
 * A paint for a line recorded into a picture, at a series width unless told
 * otherwise, joined and capped round as `CurveLine` draws.
 */
export function chartLinePaint(color: string, width: number = chartStroke.series): SkPaint {
  const paint = Skia.Paint();
  paint.setStyle(PaintStyle.Stroke);
  paint.setStrokeWidth(width);
  paint.setStrokeJoin(StrokeJoin.Round);
  paint.setStrokeCap(StrokeCap.Round);
  paint.setAntiAlias(true);
  paint.setColor(Skia.Color(color));
  return paint;
}

/**
 * `ChartBar` recorded into a picture, for a chart of many bars that draws them as one picture.
 * `paint` carries the colour and opacity, and is left filled.
 */
export function drawChartBar(
  canvas: SkCanvas,
  paint: SkPaint,
  { x, from, to, width, outline = false }: Omit<BarProps, 'color' | 'opacity'>
): void {
  const top = Math.min(from, to);
  const height = Math.abs(to - from);
  if (height <= 0 || width <= 0) return;
  const r = Math.min(barRadiusFor(width), height / 2);
  if (outline) {
    // The stroke straddles the edge, so the outline is set in by half of it to keep the bar's size.
    const inset = chartStroke.ring / 2;
    paint.setStyle(PaintStyle.Stroke);
    paint.setStrokeWidth(chartStroke.ring);
    canvas.drawRRect(
      Skia.RRectXY(
        Skia.XYWHRect(
          x - width / 2 + inset,
          top + inset,
          Math.max(0, width - 2 * inset),
          Math.max(0, height - 2 * inset)
        ),
        r,
        r
      ),
      paint
    );
    paint.setStyle(PaintStyle.Fill);
    return;
  }
  paint.setStyle(PaintStyle.Fill);
  canvas.drawRRect(Skia.RRectXY(Skia.XYWHRect(x - width / 2, top, width, height), r, r), paint);
}

/** `ChartDot` recorded into a picture: the surface ring, then the fill. */
export function drawChartDot(canvas: SkCanvas, at: XY, color: string, surface: string): void {
  const { ring, fill } = dotDisks();
  const paint = Skia.Paint();
  paint.setStyle(PaintStyle.Fill);
  paint.setAntiAlias(true);
  paint.setColor(Skia.Color(surface));
  canvas.drawCircle(at.x, at.y, ring, paint);
  paint.setColor(Skia.Color(color));
  canvas.drawCircle(at.x, at.y, fill, paint);
}

const styles = StyleSheet.create({
  triangleKey: {
    width: TRIANGLE_SIZE,
    height: TRIANGLE_SIZE,
  },
  markKey: {
    width: MARK_KEY_SIZE,
    height: MARK_KEY_SIZE,
  },
});
