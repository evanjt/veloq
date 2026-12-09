// A histogram: the finite values sorted into bins of equal width, drawn as bars
// that touch, with the count on the value axis and the bin's range in the
// tooltip. Given values, a drag bins again over the values it covers; given
// bins already made, it draws those and has nothing to bin again.

import { useRef, useState, type PointerEvent } from 'react';

import { ChartEmpty, type EmptyNote } from './ChartEmpty';
import { ValueGrid, XAxisRow } from './Axes';
import {
  TEXT_PX,
  chartMargins,
  histogramBins,
  type Bin,
  linearX,
  drawingHeight,
  plotBox,
  valueAxis,
  xAxisTicks,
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

/** What the histogram draws: the values, binned here, or the bins already made. */
type HistogramSource =
  | { values: readonly number[]; bins?: number; binned?: undefined }
  | { binned: readonly Bin[]; values?: undefined; bins?: undefined };

export type HistogramProps = HistogramSource & {
  /** Writes a value at an edge of a bin. */
  format: (value: number) => string;
  /** Writes a count for the value axis. */
  count: (n: number) => string;
  /** The readout's text for a bin. */
  binText: (low: number, high: number, n: number) => string;
  xTitle: string;
  yTitle: string;
  colour: string;
  label: string;
  empty: string;
  /** The cause of the empty state and an action that would fill it. */
  emptyNote?: EmptyNote;
  width?: number;
  height?: number;
  /** Written on the button that undoes a zoom. */
  resetLabel?: string;
  /** The page and the period, which name the files the menu saves. Unset, the label does. */
  exportAs?: readonly string[];
};

const DEFAULT_BINS = 12;

export function Histogram(props: HistogramProps) {
  const ref = useRef<HTMLElement>(null);
  const width = useWidth(ref, props.width);
  const measure = useMeasure(ref);
  const [at, setAt] = useState<number | null>(null);
  const [zoom, setZoom] = useState<[number, number] | null>(null);
  const [tabled, setTabled] = useState(false);
  const values = props.values ?? [];
  const within = (range: [number, number]) =>
    values.filter((value) => value >= range[0] && value <= range[1]);
  const shown = zoom ? within(zoom) : values;
  const bins: readonly Bin[] = props.binned ?? histogramBins(shown, props.bins ?? DEFAULT_BINS);
  const lowest = bins[0]?.low ?? 0;
  const highest = bins[bins.length - 1]?.high ?? 1;
  const axis = valueAxis(
    bins.map((bin) => bin.count),
    true
  );
  const margins = chartMargins({
    yLabels: axis.ticks.map(props.count),
    measure,
    xTitle: true,
    yTitle: true,
  });
  const height = drawingHeight(width, margins, props.height);
  const box = plotBox(width, height, margins);
  const domain: [number, number] = [lowest, highest];
  const x = linearX(domain, box.left, box.right);
  const brush = useBrush(x, values.length > 1, (next) => {
    if (within(next).length === 0) return;
    setZoom(next);
  });
  const sorted = values.filter(Number.isFinite);
  const full: [number, number] = [Math.min(...sorted), Math.max(...sorted)];
  const zoomTo = (next: [number, number] | null) => {
    if (next === null || within(next).length > 0) setZoom(next);
  };
  const keys = useChartKeys({
    at,
    setAt,
    count: bins.length,
    onReset: () => setZoom(null),
    onZoomIn: () => zoomTo(zoomIn(domain)),
    onZoomOut: () => zoomTo(zoomOut(domain, full)),
    onZoom: (r) => {
      const low = bins[r.from]?.low;
      const high = bins[r.to]?.high;
      if (low !== undefined && high !== undefined) zoomTo([low, high]);
    },
  });
  const table = chartTable(
    [props.xTitle, props.yTitle],
    bins.map((_, i) => i),
    (i) => {
      const b = bins[i];
      return b ? [`${props.format(b.low)} – ${props.format(b.high)}`, props.count(b.count)] : [];
    }
  );
  const menu = {
    table,
    names: props.exportAs ?? [props.label],
    zoomedTo: zoom === null ? null : `${props.format(lowest)} ${props.format(highest)}`,
    frame: ref,
    tabled,
    onTabled: setTabled,
    onZoomIn: () => zoomTo(zoomIn(domain)),
    onZoomOut: () => zoomTo(zoomOut(domain, full)),
  };
  if (bins.length === 0)
    return (
      <ChartEmpty title={props.empty} {...(props.emptyNote ? { note: props.emptyNote } : {})} />
    );

  const ticks = xAxisTicks({
    kind: 'number',
    domain,
    box,
    measure,
    width,
    format: props.format,
  });
  const baseline = yOf(0, axis, box);
  const pixelOf = (event: PointerEvent<SVGSVGElement>) =>
    event.clientX - event.currentTarget.getBoundingClientRect().left;
  const binAt = (px: number) => {
    const value = x.value(px);
    const found = bins.findIndex((bin) => value >= bin.low && value < bin.high);
    return found >= 0 ? found : px >= box.right ? bins.length - 1 : null;
  };
  const bin = at === null || brush.drag ? null : bins[at];
  const text = bin ? props.binText(bin.low, bin.high, bin.count) : ' ';
  const dragLeft = brush.drag ? Math.min(brush.drag.from, brush.drag.to) : 0;
  const dragRight = brush.drag ? Math.max(brush.drag.from, brush.drag.to) : 0;
  const middle = bin ? x.position((bin.low + bin.high) / 2) : 0;
  return (
    <figure className="chart histogram" ref={ref}>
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
              else setAt(binAt(px));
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
              format={props.count}
              title={props.yTitle}
              width={width}
              measure={measure}
            />
            <XAxisRow ticks={ticks} box={box} title={props.xTitle} measure={measure} />
            {bins.map((b, i) => (
              <rect
                key={b.low}
                className="mark-bar"
                x={x.position(b.low) + 0.5}
                y={yOf(b.count, axis, box)}
                width={Math.max(x.position(b.high) - x.position(b.low) - 1, 1)}
                height={baseline - yOf(b.count, axis, box)}
                fill={props.colour}
                opacity={i === at ? 1 : 0.85}
              />
            ))}
            {keys.range ? (
              <rect
                className="brush"
                x={x.position(bins[keys.range.from]?.low ?? NaN)}
                y={box.top}
                width={
                  x.position(bins[keys.range.to]?.high ?? NaN) -
                  x.position(bins[keys.range.from]?.low ?? NaN)
                }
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
            lines={bin ? [text] : []}
            x={middle}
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
