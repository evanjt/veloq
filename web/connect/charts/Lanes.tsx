// Lanes stacked on one shared x axis, distance or time. Every lane keeps its own
// value scale and unit, and a sample has the same x in all of them, so one
// crosshair runs through the stack and one readout names every lane. A drag
// across the stack zooms every lane to that range, a button resets it, and the
// range is reported as sample indexes.

import { useId, useRef, useState, type PointerEvent } from 'react';

import { ValueGrid, XAxisRow } from './Axes';
import {
  laneHeight,
  TEXT_PX,
  chartMargins,
  indexRange,
  zoomIn,
  zoomOut,
  linearX,
  nearestIndex,
  LANE_GAP,
  stackLayout,
  tickWriter,
  valueAxis,
  type AxisUnit,
  thinnedIndexes,
  xAxisTicks,
  yOf,
  type Box,
  type IndexRange,
  type ValueAxis,
} from './scale';
import { Readout, Tooltip } from './Tooltip';
import { ChartTableView, ChartToolbar } from './ChartToolbar';
import { chartTable } from './chartTable';
import { useBrush } from './useBrush';
import { useChartKeys } from './useChartKeys';
import { useMeasure, useWidth } from './useSize';

/** One line of a lane that overlays several, such as one activity among those compared. */
export type LaneLine = {
  key: string;
  name: string;
  colour: string;
  values: readonly number[];
};

export type LaneSeries = {
  key: string;
  name: string;
  unit: string;
  /** A CSS colour from the stream tokens. */
  colour: string;
  /** One value per shared sample; a gap is NaN. Unused when the lane has `overlays`. */
  values: readonly number[];
  /** Lines drawn together on the lane's one scale, in place of `values`; each reads out under its name. */
  overlays?: readonly LaneLine[];
  /** A name for the lane at each sample, in place of `name`; null keeps the lane's own. */
  labels?: readonly (string | null)[];
  /** Fill under the line, for a quantity whose area reads as an amount. */
  fill?: boolean;
  /** Pin the low end of the scale at or below zero. */
  zero?: boolean;
  /** The unit the lane ticks in; unset, ticks fall on round stored values. */
  axisUnit?: AxisUnit;
  /** Writes a value for the tick labels and the readout. */
  format?: (value: number) => string;
};

export type LanesProps = {
  /** The shared x value of every sample, which do not decrease: metres, or seconds. */
  xs: readonly number[];
  /** A number axis ticks on round values; a duration axis on whole minutes and hours. */
  xKind: 'number' | 'time' | 'duration';
  /** Writes an x value for a tick and the readout's heading. */
  xFormat: (value: number) => string;
  /** Writes the x value in the tooltip heading, with its unit when the axis title carries it; defaults to `xFormat`. */
  xHeading?: (value: number) => string;
  xTitle: string;
  lanes: readonly LaneSeries[];
  /** The crosshair's sample, shared with whatever else shows the position; left out, the lanes keep their own. */
  at?: number | null;
  onAt?: (index: number | null) => void;
  /** Told the samples a brush covers, or null when the zoom is reset. */
  onRange?: (range: IndexRange | null) => void;
  /** A range the page sets from outside, such as a chosen interval; it zooms the lanes to it until it is null or the zoom is reset. */
  focus?: IndexRange | null;
  /** Spans lit on every lane without zooming, such as laps chosen with a lap between them. */
  bands?: readonly IndexRange[];
  label: string;
  /** Written in the readout for a lane with no value at the sample. */
  none: string;
  resetLabel?: string;
  /** The page and the period, which name the files the menu saves. Unset, the label does. */
  exportAs?: readonly string[];
  /** Draws at this width rather than measuring one; for a drawing made without a browser. */
  width?: number;
  /** The most samples a lane draws; a longer range is thinned evenly. */
  maxPoints?: number;
};

const DEFAULT_MAX_POINTS = 400;

/** The lines a lane draws: its overlays, else its own values. */
const linesOf = (lane: LaneSeries): readonly LaneLine[] =>
  lane.overlays ?? [{ key: lane.key, name: lane.name, colour: lane.colour, values: lane.values }];

const plain = (value: number) => String(Math.round(value * 10) / 10);

const finiteIn = (values: readonly number[], indexes: readonly number[]) =>
  indexes.flatMap((i) => {
    const v = values[i];
    return v !== undefined && Number.isFinite(v) ? [v] : [];
  });

/** A lane's line as subpaths that break at every gap; a lone sample is a zero-length segment. */
function runs(points: ({ x: number; y: number } | null)[]): {
  line: string;
  runs: { x: number; y: number }[][];
} {
  const groups: { x: number; y: number }[][] = [];
  let open: { x: number; y: number }[] | null = null;
  for (const point of points) {
    if (!point) {
      open = null;
      continue;
    }
    if (!open) {
      open = [];
      groups.push(open);
    }
    open.push(point);
  }
  const at = (p: { x: number; y: number }) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
  const line = groups
    .map(([head, ...rest]) =>
      head
        ? `M${at(head)}${rest.length === 0 ? `L${at(head)}` : rest.map((p) => `L${at(p)}`).join('')}`
        : ''
    )
    .join('');
  return { line, runs: groups };
}

function areaPath(group: { x: number; y: number }[], baseline: number): string {
  const first = group[0];
  const last = group[group.length - 1];
  if (!first || !last) return '';
  return `M${first.x.toFixed(1)} ${baseline.toFixed(1)}${group.map((p) => `L${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('')}L${last.x.toFixed(1)} ${baseline.toFixed(1)}Z`;
}

export function Lanes(props: LanesProps) {
  const { xs, lanes } = props;
  const ref = useRef<HTMLElement>(null);
  const width = useWidth(ref, props.width);
  const measure = useMeasure(ref);
  const clip = useId().replace(/:/g, '');
  const [zoom, setZoom] = useState<[number, number] | null>(null);
  const [tabled, setTabled] = useState(false);
  const [own, setOwn] = useState<number | null>(null);
  const shared = props.at !== undefined;
  const heldAt = shared ? (props.at ?? null) : own;
  const setAt = (next: number | null) => {
    if (!shared) setOwn(next);
    props.onAt?.(next);
  };

  const first = xs[0];
  const last = xs[xs.length - 1];
  const full: [number, number] = [first ?? 0, last ?? 0];
  const focused: [number, number] | null =
    props.focus && xs[props.focus.from] !== undefined && xs[props.focus.to] !== undefined
      ? [xs[props.focus.from] as number, xs[props.focus.to] as number]
      : null;
  const domain = focused ?? zoom ?? full;
  const inRange = xs.flatMap((x, i) => (x >= domain[0] && x <= domain[1] ? [i] : []));
  // A cursor outside the zoom, such as a position shared from the map, draws nothing.
  const at = heldAt !== null && inRange.includes(heldAt) ? heldAt : null;
  const picks = thinnedIndexes(
    xs,
    lanes.flatMap((lane) => linesOf(lane).map((line) => line.values)),
    domain[0],
    domain[1],
    props.maxPoints ?? DEFAULT_MAX_POINTS
  );

  const axes: ValueAxis[] = lanes.map((lane) =>
    valueAxis(
      linesOf(lane).flatMap((line) => finiteIn(line.values, inRange)),
      lane.zero ?? false,
      3,
      lane.axisUnit
    )
  );
  const formats = lanes.map((lane) => lane.format ?? plain);
  const tickFormats = lanes.map((lane, n) =>
    tickWriter(lane.axisUnit, axes[n]?.ticks ?? [], lane.format ?? plain)
  );
  const margins = chartMargins({
    yLabels: axes.flatMap((axis, n) => axis.ticks.map(tickFormats[n] ?? plain)),
    measure,
    xTitle: true,
    yTitle: false,
  });
  const stack = stackLayout({
    width,
    lanes: lanes.length,
    laneHeight: laneHeight(width - margins.left - margins.right),
    margins,
  });
  const edge: Box | undefined = stack.lanes[0]?.box;
  const xScale = linearX(domain, edge?.left ?? 0, edge?.right ?? width);
  const brush = useBrush(xScale, xs.length > 1, (next) => {
    setZoom(next);
    props.onRange?.(indexRange(xs, next[0], next[1]));
  });

  const reset = () => {
    setZoom(null);
    props.onRange?.(null);
  };
  const zoomTo = (next: [number, number] | null) => {
    if (next === null) {
      reset();
      return;
    }
    setZoom(next);
    props.onRange?.(indexRange(xs, next[0], next[1]));
  };
  const keys = useChartKeys({
    at: at === null ? null : inRange.indexOf(at),
    setAt: (next) => setAt(next === null ? null : (inRange[next] ?? null)),
    count: inRange.length,
    onReset: reset,
    onZoomIn: () => zoomTo(zoomIn(domain)),
    onZoomOut: () => zoomTo(zoomOut(domain, full)),
    onZoom: (r) => zoomTo([xs[inRange[r.from] ?? NaN] ?? NaN, xs[inRange[r.to] ?? NaN] ?? NaN]),
  });

  const table = chartTable(
    [
      props.xTitle,
      ...lanes.flatMap((lane) =>
        linesOf(lane).map((line) =>
          lane.overlays ? `${lane.name} ${line.name} (${lane.unit})` : `${lane.name} (${lane.unit})`
        )
      ),
    ],
    inRange,
    (i) => [
      props.xFormat(xs[i] ?? NaN),
      ...lanes.flatMap((lane, n) =>
        linesOf(lane).map((line) => {
          const v = line.values[i];
          return v !== undefined && Number.isFinite(v) ? (formats[n] ?? plain)(v) : null;
        })
      ),
    ]
  );
  const firstShown = inRange[0];
  const lastShown = inRange[inRange.length - 1];
  const isZoomed = zoom !== null || focused !== null;
  const menu = {
    table,
    names: props.exportAs ?? [props.label],
    zoomedTo:
      isZoomed && firstShown !== undefined && lastShown !== undefined
        ? `${props.xFormat(xs[firstShown] ?? NaN)} ${props.xFormat(xs[lastShown] ?? NaN)}`
        : null,
    frame: ref,
    tabled,
    onTabled: setTabled,
    onZoomIn: () => zoomTo(zoomIn(domain)),
    onZoomOut: () => zoomTo(zoomOut(domain, full)),
  };

  const lastBox = stack.lanes[stack.lanes.length - 1]?.box;
  if (xs.length === 0 || lanes.length === 0 || !edge || !lastBox) return null;
  const top = edge.top;
  const bottom = lastBox.bottom;

  const pixelOf = (event: PointerEvent<SVGSVGElement>) =>
    event.clientX - event.currentTarget.getBoundingClientRect().left;

  const ticks = xAxisTicks({
    kind: props.xKind,
    domain,
    box: edge,
    measure,
    width,
    format: props.xFormat,
  });
  const atX = at === null ? null : xScale.position(xs[at] ?? NaN);
  const lines =
    at === null
      ? []
      : [
          (props.xHeading ?? props.xFormat)(xs[at] ?? NaN),
          ...lanes.map((lane, n) => {
            const write = (name: string, v: number | undefined) => {
              const shown =
                v !== undefined && Number.isFinite(v) ? (formats[n] ?? plain)(v) : props.none;
              return `${name} ${shown}${shown === props.none ? '' : ` ${lane.unit}`}`;
            };
            return lane.overlays
              ? `${lane.name}: ${lane.overlays.map((line) => write(line.name, line.values[at ?? 0])).join(', ')}`
              : write(lane.labels?.[at ?? 0] ?? lane.name, lane.values[at ?? 0]);
          }),
        ];
  const readout = at === null ? ' ' : lines.join(' · ');
  const tipLines = brush.drag ? [] : lines;
  const dragLeft = brush.drag ? Math.min(brush.drag.from, brush.drag.to) : 0;
  const dragRight = brush.drag ? Math.max(brush.drag.from, brush.drag.to) : 0;

  return (
    <figure className="chart lanes" ref={ref}>
      <ChartToolbar zoomed={isZoomed} resetLabel={props.resetLabel} onReset={reset} data={menu} />
      {tabled ? (
        <ChartTableView table={table} label={props.label} />
      ) : (
        <>
          <svg
            width={width}
            height={stack.height}
            viewBox={`0 0 ${width} ${stack.height}`}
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
              else {
                const index = nearestIndex(xs, xScale.value(px));
                setAt(index < 0 ? null : index);
              }
            }}
            onPointerUp={() => {
              brush.end();
            }}
            onPointerCancel={brush.cancel}
            onPointerLeave={() => {
              if (!brush.drag) setAt(null);
            }}
            onDoubleClick={reset}
            onKeyDown={keys.onKeyDown}
            onBlur={() => setAt(null)}
          >
            <defs>
              <clipPath id={clip}>
                <rect x={edge.left} y={top} width={edge.right - edge.left} height={bottom - top} />
              </clipPath>
            </defs>
            {lanes.map((lane, n) => {
              const box = stack.lanes[n]?.box;
              const axis = axes[n];
              if (!box || !axis) return null;
              const drawn = linesOf(lane).map((line) =>
                runs(
                  picks.map((i) => {
                    const v = line.values[i];
                    return v !== undefined && Number.isFinite(v)
                      ? { x: xScale.position(xs[i] ?? NaN), y: yOf(v, axis, box) }
                      : null;
                  })
                )
              );
              const baseline = yOf(Math.max(axis.low, 0), axis, box);
              return (
                <g key={lane.key} className="lane" data-lane={lane.key}>
                  {n > 0 ? (
                    <line
                      className="divider"
                      x1={0}
                      x2={width}
                      y1={box.top - LANE_GAP / 2}
                      y2={box.top - LANE_GAP / 2}
                    />
                  ) : null}
                  <ValueGrid
                    axis={axis}
                    box={box}
                    format={tickFormats[n] ?? plain}
                    title={`${lane.name} (${lane.unit})`}
                    inline
                    width={width}
                    measure={measure}
                  />
                  <g clipPath={`url(#${clip})`}>
                    {(props.bands ?? []).map((band) => {
                      const left = xScale.position(xs[band.from] ?? NaN);
                      const right = xScale.position(xs[band.to] ?? NaN);
                      return Number.isFinite(left) && Number.isFinite(right) ? (
                        <rect
                          key={`${band.from}-${band.to}`}
                          className="lane-band"
                          x={Math.min(left, right)}
                          y={box.top}
                          width={Math.abs(right - left)}
                          height={box.bottom - box.top}
                        />
                      ) : null;
                    })}
                    {linesOf(lane).map((line, l) => (
                      <g key={line.key}>
                        {lane.fill
                          ? (drawn[l]?.runs ?? []).map((group, g) => (
                              <path
                                key={g}
                                className="mark-area"
                                d={areaPath(group, baseline)}
                                fill={line.colour}
                              />
                            ))
                          : null}
                        <path
                          className="mark-line"
                          d={drawn[l]?.line ?? ''}
                          fill="none"
                          stroke={line.colour}
                        />
                      </g>
                    ))}
                  </g>
                  {atX === null
                    ? null
                    : linesOf(lane).map((line) => {
                        const dot = line.values[at ?? 0];
                        return dot !== undefined && Number.isFinite(dot) ? (
                          <circle
                            key={line.key}
                            className="crosshair-dot"
                            cx={atX}
                            cy={yOf(dot, axis, box)}
                            r={4}
                            fill={line.colour}
                          />
                        ) : null;
                      })}
                </g>
              );
            })}
            <XAxisRow ticks={ticks} box={lastBox} title={props.xTitle} measure={measure} />
            {atX === null ? null : (
              <line className="crosshair" x1={atX} x2={atX} y1={top} y2={bottom} />
            )}
            {keys.range ? (
              <rect
                className="brush"
                x={xScale.position(xs[inRange[keys.range.from] ?? NaN] ?? NaN)}
                y={top}
                width={
                  xScale.position(xs[inRange[keys.range.to] ?? NaN] ?? NaN) -
                  xScale.position(xs[inRange[keys.range.from] ?? NaN] ?? NaN)
                }
                height={bottom - top}
              />
            ) : null}
            {brush.drag ? (
              <rect
                className="brush"
                x={dragLeft}
                y={top}
                width={dragRight - dragLeft}
                height={bottom - top}
              />
            ) : null}
          </svg>
          <Tooltip
            lines={atX === null ? [] : tipLines}
            x={atX ?? 0}
            left={edge.left}
            right={edge.right}
            top={edge.top}
            measure={measure}
          />
          <Readout text={readout} />
        </>
      )}
    </figure>
  );
}
