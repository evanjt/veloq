// A curve over a log axis: power against duration, or time against distance.
// The x axis is logarithmic, ticked on round durations or distances, with the
// crosshair snapping to the sample nearest the pointer and a drag zooming to the
// samples it covers.

import { useRef, useState, type PointerEvent } from 'react';

import { curveLineSvg } from '@/shared/charts/curvePath';
import { polylineSvgPath } from '@/shared/charts/svgPath';

import { ChartEmpty, type EmptyNote } from './ChartEmpty';
import { ValueGrid, XAxisRow } from './Axes';
import {
  TEXT_PX,
  categoryTicks,
  chartMargins,
  logTicks,
  logX,
  drawingHeight,
  nearestIndex,
  plotBox,
  tickWriter,
  valueAxis,
  type AxisUnit,
  yOf,
  zoomIn,
  zoomOut,
} from './scale';
import { Readout, Tooltip } from './Tooltip';
import { ChartTableView, ChartToolbar } from './ChartToolbar';
import { chartTable } from './chartTable';
import { useBrush } from './useBrush';
import { useChartKeys } from './useChartKeys';
import { useMeasure, useWidth } from './useSize';

export type CurveProps = {
  /** The x of each sample, positive and increasing: seconds or metres. */
  xs: readonly number[];
  ys: readonly number[];
  /** The round values the x axis may tick on. */
  xTicks: readonly number[];
  xFormat: (value: number) => string;
  yFormat: (value: number) => string;
  /** The unit the y axis ticks in; unset, ticks fall on round stored values. */
  yUnit?: AxisUnit;
  xTitle: string;
  yTitle: string;
  colour: string;
  label: string;
  empty: string;
  /** The cause of the empty state and an action that would fill it. */
  emptyNote?: EmptyNote;
  /** The reading under the crosshair. */
  readout: (x: number, y: number) => string;
  width?: number;
  height?: number;
  /** Written on the button that undoes a zoom. */
  resetLabel?: string;
  /** The page and the period, which name the files the menu saves. Unset, the label does. */
  exportAs?: readonly string[];
};

export function Curve(props: CurveProps) {
  const ref = useRef<HTMLElement>(null);
  const width = useWidth(ref, props.width);
  const measure = useMeasure(ref);
  const [at, setAt] = useState<number | null>(null);
  const [zoom, setZoom] = useState<[number, number] | null>(null);
  const [tabled, setTabled] = useState(false);
  const all = props.xs.flatMap((x, i) => {
    const y = props.ys[i];
    return x > 0 && y !== undefined && Number.isFinite(y) ? [{ x, y }] : [];
  });
  const withIn = (domain: [number, number]) =>
    all.filter((s) => s.x >= domain[0] && s.x <= domain[1]);
  const first = all[0]?.x ?? 1;
  const last = all[all.length - 1]?.x ?? 1;
  const domain = zoom ?? [first, last];
  const samples = withIn(domain);
  const low = samples[0]?.x ?? 1;
  const high = samples[samples.length - 1]?.x ?? 1;
  const axis = valueAxis(
    samples.map((s) => s.y),
    false,
    4,
    props.yUnit
  );
  const yTick = tickWriter(props.yUnit, axis.ticks, props.yFormat);
  const margins = chartMargins({
    yLabels: axis.ticks.map(yTick),
    measure,
    xTitle: true,
    yTitle: true,
  });
  const height = drawingHeight(width, margins, props.height);
  const box = plotBox(width, height, margins);
  const xScale = logX([low, high], box.left, box.right);
  const brush = useBrush(xScale, all.length > 1, (next) => {
    if (withIn(next).length <= 1) return;
    setZoom(next);
  });
  const full: [number, number] = [first, last];
  const zoomTo = (next: [number, number] | null) => {
    if (next === null || withIn(next).length > 1) setZoom(next);
  };
  const logged = (next: [number, number] | null): [number, number] | null =>
    next && [Math.exp(next[0]), Math.exp(next[1])];
  const logOf = (d: [number, number]): [number, number] => [Math.log(d[0]), Math.log(d[1])];
  const keys = useChartKeys({
    at,
    setAt,
    count: samples.length,
    onReset: () => setZoom(null),
    onZoomIn: () => zoomTo(logged(zoomIn(logOf(domain)))),
    onZoomOut: () => {
      const next = zoomOut(logOf(domain), logOf(full));
      zoomTo(next === null ? null : logged(next));
    },
    onZoom: (r) => {
      const low = samples[r.from]?.x;
      const high = samples[r.to]?.x;
      if (low !== undefined && high !== undefined) zoomTo([low, high]);
    },
  });
  const table = chartTable(
    [props.xTitle, props.yTitle],
    samples.map((_, i) => i),
    (i) => {
      const s = samples[i];
      return s ? [props.xFormat(s.x), props.yFormat(s.y)] : [];
    }
  );
  const menu = {
    table,
    names: props.exportAs ?? [props.label],
    zoomedTo: zoom === null ? null : `${props.xFormat(low)} ${props.xFormat(high)}`,
    frame: ref,
    tabled,
    onTabled: setTabled,
    onZoomIn: () => zoomTo(logged(zoomIn(logOf(domain)))),
    onZoomOut: () => {
      const next = zoomOut(logOf(domain), logOf(full));
      zoomTo(next === null ? null : logged(next));
    },
  };
  if (all.length < 2)
    return (
      <ChartEmpty title={props.empty} {...(props.emptyNote ? { note: props.emptyNote } : {})} />
    );

  const tickValues = logTicks([low, high], props.xTicks);
  const ticks = categoryTicks(
    tickValues.map(props.xFormat),
    tickValues.map(xScale.position),
    width,
    measure,
    box.left
  );
  const points = samples.map((s) => ({ x: xScale.position(s.x), y: yOf(s.y, axis, box) }));
  const d =
    points.length > 40
      ? polylineSvgPath(points)
      : (curveLineSvg(points, 'monotone') ?? polylineSvgPath(points));
  const pixelOf = (event: PointerEvent<SVGSVGElement>) =>
    event.clientX - event.currentTarget.getBoundingClientRect().left;
  const sample = at === null || brush.drag ? null : samples[at];
  const marker = at === null ? undefined : points[at];
  const text = sample ? props.readout(sample.x, sample.y) : ' ';
  const dragLeft = brush.drag ? Math.min(brush.drag.from, brush.drag.to) : 0;
  const dragRight = brush.drag ? Math.max(brush.drag.from, brush.drag.to) : 0;
  return (
    <figure className="chart curve" ref={ref}>
      <ChartToolbar
        zoomed={zoom !== null}
        resetLabel={props.resetLabel}
        onReset={() => setZoom(null)}
        data={menu}
      />
      {tabled ? (
        <ChartTableView table={table} label={props.label} />
      ) : (
        <>
          <svg
            width={width}
            height={height}
            viewBox={`0 0 ${width} ${height}`}
            fontSize={TEXT_PX}
            role="group"
            aria-label={props.label}
            tabIndex={0}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.currentTarget.setPointerCapture?.(event.pointerId);
              brush.start(pixelOf(event));
            }}
            onPointerMove={(event) => {
              const px = pixelOf(event);
              if (brush.drag) brush.move(px);
              else
                setAt(
                  nearestIndex(
                    points.map((p) => p.x),
                    px
                  )
                );
            }}
            onPointerUp={() => {
              brush.end();
            }}
            onPointerCancel={brush.cancel}
            onPointerLeave={() => {
              if (!brush.drag) setAt(null);
            }}
            onDoubleClick={() => setZoom(null)}
            onKeyDown={keys.onKeyDown}
            onBlur={() => setAt(null)}
          >
            <ValueGrid
              axis={axis}
              box={box}
              format={yTick}
              title={props.yTitle}
              width={width}
              measure={measure}
            />
            <XAxisRow ticks={ticks} box={box} title={props.xTitle} measure={measure} />
            <path className="mark-line" d={d} fill="none" stroke={props.colour} />
            {sample && marker ? (
              <>
                <line
                  className="crosshair"
                  x1={marker.x}
                  x2={marker.x}
                  y1={box.top}
                  y2={box.bottom}
                />
                <circle
                  className="crosshair-dot"
                  cx={marker.x}
                  cy={marker.y}
                  r={4}
                  fill={props.colour}
                />
              </>
            ) : null}
            {keys.range ? (
              <rect
                className="brush"
                x={points[keys.range.from]?.x ?? 0}
                y={box.top}
                width={(points[keys.range.to]?.x ?? 0) - (points[keys.range.from]?.x ?? 0)}
                height={box.bottom - box.top}
              />
            ) : null}
            {brush.drag ? (
              <rect
                className="brush"
                x={dragLeft}
                y={box.top}
                width={dragRight - dragLeft}
                height={box.bottom - box.top}
              />
            ) : null}
          </svg>
          <Tooltip
            lines={sample ? [text] : []}
            x={marker?.x ?? 0}
            left={box.left}
            right={box.right}
            top={box.top}
            measure={measure}
          />
          <Readout text={text} />
        </>
      )}
    </figure>
  );
}
