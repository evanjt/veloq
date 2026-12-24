// The connect page's chart kit: line, area, bar, stacked and scatter marks on
// one plot with labelled axes, a quiet grid, a legend, a crosshair that follows
// the pointer and the arrow keys, brushing to zoom, and an empty state. Drawn as
// SVG in the page's colour variables, so both colour schemes are covered. The
// drawing is as wide as its card, so text is 12 px at any width.

import { useId, useRef, useState, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { curveAreaSvg, curveLineSvg } from '@/shared/charts/curvePath';
import { bandSvgPath, polylineSvgPath } from '@/shared/charts/svgPath';

import { Chip, ChipGroup } from '../ui';
import { ChartEmpty, type EmptyNote } from './ChartEmpty';
import { ValueGrid, XAxisRow } from './Axes';
import {
  TEXT_PX,
  categoryTicks,
  chartMargins,
  indexAtPointer,
  indexRange,
  zoomIn,
  zoomOut,
  linearX,
  nearestIndex,
  drawingHeight,
  plotBox,
  tickWriter,
  valueAxis,
  type AxisUnit,
  xAxisTicks,
  xOfIndex,
  yOf,
  type IndexRange,
  type Trend,
} from './scale';
import { legendEntries, showsLegend } from './legend';
import { Readout, Tooltip } from './Tooltip';
import { ChartTableView, ChartToolbar } from './ChartToolbar';
import { chartTable } from './chartTable';
import { useBrush } from './useBrush';
import { useChartKeys } from './useChartKeys';
import { useMeasure, useWidth } from './useSize';

export type Kind = 'line' | 'area' | 'bar' | 'stacked' | 'scatter';

export type Series = {
  /** What the series stands for, when it stands for one thing: an attempt's activity. Written on its line. */
  id?: string;
  /** The legend entry and the readout's name for the series. */
  name: string;
  /** A CSS colour, normally one of the page's variables. */
  colour: string;
  /** The unit the values are in, written in the table's column header. */
  unit?: string;
  /** One value per category; null is a gap. */
  values: (number | null)[];
};

/** A real x position for each category, so points are spaced by their value, not their order. */
export type XValues = {
  values: readonly number[];
  /** A date axis counts milliseconds and ticks on calendar boundaries; a number axis ticks on round values. */
  kind: 'time' | 'number';
  /** Writes a number tick; a date axis writes its own. */
  format?: (value: number) => string;
  /** The locale a date axis writes its labels in. */
  locale?: string;
};

/** A profile behind the marks: its points, and the runs of them each filled in one colour. */
export type Backdrop = {
  /** The readout's name for the profile. */
  name: string;
  x: readonly number[];
  values: readonly number[];
  runs: readonly { from: number; to: number; colour: string }[];
  format: (value: number) => string;
};

/** The share of the plot's height a backdrop rises through, so the marks keep clear room above it. */
const BACKDROP_RISE = 0.6;

/** The paths of a backdrop's runs and its outline, on a scale of its own from the plot's floor. */
function backdropPaths(
  backdrop: Backdrop,
  xPosition: (value: number) => number,
  box: { top: number; bottom: number }
): { fills: { d: string; colour: string; key: string }[]; outline: string } {
  const finite = backdrop.values.filter(Number.isFinite);
  if (finite.length === 0) return { fills: [], outline: '' };
  const low = Math.min(...finite);
  const high = Math.max(...finite);
  const rise = (box.bottom - box.top) * BACKDROP_RISE;
  const y = (value: number) =>
    high > low ? box.bottom - ((value - low) / (high - low)) * rise : box.bottom - rise / 2;
  const point = (at: number) =>
    `${xPosition(backdrop.x[at] ?? NaN)} ${y(backdrop.values[at] ?? low)}`;
  const fills = backdrop.runs.map((run) => {
    let d = `M${xPosition(backdrop.x[run.from] ?? NaN)} ${box.bottom}`;
    for (let at = run.from; at <= run.to; at += 1) d += `L${point(at)}`;
    d += `L${xPosition(backdrop.x[run.to] ?? NaN)} ${box.bottom}Z`;
    return { d, colour: run.colour, key: `${run.from}-${run.to}` };
  });
  const outline = backdrop.values.map((_, at) => `${at === 0 ? 'M' : 'L'}${point(at)}`).join('');
  return { fills, outline };
}

/** The backdrop's value nearest to `x`, or null with none. */
function backdropAt(backdrop: Backdrop, x: number): number | null {
  let best: number | null = null;
  let gap = Infinity;
  backdrop.x.forEach((at, index) => {
    const value = backdrop.values[index];
    if (value === undefined || !Number.isFinite(value) || Math.abs(at - x) >= gap) return;
    gap = Math.abs(at - x);
    best = value;
  });
  return best;
}

/** One point of a curve band: the curve's value at `time`, and the band's edges there. */
export type CurveBandPoint = { time: number; value: number; lower: number; upper: number };

export type ChartProps = {
  kind: Kind;
  /** One label per category: the readout's heading, and the x axis unless `x` is given. */
  categories: string[];
  series: Series[];
  /** Writes a value for an axis tick and the readout. */
  format: (value: number) => string;
  /** The unit the y axis ticks in; unset, ticks fall on round stored values. */
  unit?: AxisUnit;
  x?: XValues;
  /** Shaded value ranges behind the marks, clipped to the axis. */
  bands?: { name: string; colour: string; from: number; to: number }[];
  /** For a bar chart, one x axis label per category; null leaves that category unlabelled. */
  tickLabels?: (string | null)[];
  /** The axis titles, with units, drawn beside the axes. */
  xTitle?: string;
  yTitle?: string;
  /** Names the drawing for assistive technology. */
  label: string;
  /** Shown instead of the plot when no value is finite. */
  empty: string;
  /** The cause of the empty state and an action that would fill it. */
  emptyNote?: EmptyNote;
  /** Written in the readout for a category with no value. */
  none: string;
  /** Called when a scatter dot or a bar is clicked, or a line chart is clicked at a point. */
  onPick?: (index: number) => void;
  /** The category drawn as picked. */
  picked?: number | null;
  /** The crosshair's category, when a parent shares it between charts; unset, the chart keeps its own. */
  at?: number | null;
  /** Told the category under the pointer or keys, or null when the crosshair leaves. */
  onAt?: (index: number | null) => void;
  /**
   * The line and band of one standard deviation a scatter draws, as the data's
   * owner fitted them. The chart fits nothing of its own.
   */
  trend?: Trend | null;
  /**
   * Draws a curve through the points' values, with the band between their lower and upper values
   * behind it. A point's `time` is in the x values' units, milliseconds on a date axis. Points
   * outside the visible range are left out of the drawing and of the value axis.
   */
  curveBand?: { points: readonly CurveBandPoint[] };
  /**
   * A line that holds each value until the next x, such as a record that stands until beaten.
   * Its x values are the chart's own, so a date axis takes milliseconds.
   */
  steps?: {
    name: string;
    colour: string;
    points: readonly (readonly [x: number, value: number])[];
  };
  /** Points drawn as dots on the plot, such as the days a figure changed. X is the chart's own units. */
  marks?: {
    name: string;
    colour: string;
    points: readonly (readonly [x: number, value: number])[];
  };
  /**
   * A profile drawn behind the marks on a scale of its own, such as the ground's elevation under
   * efforts along it: each run of points filled in its own colour. It moves neither axis, and the
   * readout names its value at the crosshair. Its `x` values are the chart's own units.
   */
  backdrop?: Backdrop;
  /** Told the categories a brush covers, or null when the zoom is reset. A bar chart cannot be brushed. */
  onRange?: (range: IndexRange | null) => void;
  /** The reset button's text, which appears while zoomed. */
  resetLabel?: string;
  /** The page and the period, which name the files the menu saves. Unset, the label does. */
  exportAs?: readonly string[];
  /** The plot's height in pixels. */
  height?: number;
  /** Draws at this width rather than measuring one; for a drawing made without a browser. */
  width?: number;
};

/** How far in pixels a click may land from a dot's centre and still pick it. */
const DOT_REACH = 12;

/** The path of a step line: each point's value held across to the next x, the last to `end`. */
function stepPath(
  points: readonly (readonly [number, number])[],
  xScale: { position: (value: number) => number },
  end: number,
  axis: Parameters<typeof yOf>[1],
  box: Parameters<typeof yOf>[2]
): string {
  const sorted = [...points].sort((a, b) => a[0] - b[0]);
  const first = sorted[0];
  if (!first) return '';
  let d = `M${xScale.position(first[0])} ${yOf(first[1], axis, box)}`;
  for (const [at, value] of sorted.slice(1)) {
    d += `H${xScale.position(at)}V${yOf(value, axis, box)}`;
  }
  return `${d}H${xScale.position(Math.max(end, sorted[sorted.length - 1]?.[0] ?? end))}`;
}

/** The values the value axis must cover: stacks add up, the rest stand alone. */
function axisValues(kind: Kind, series: Series[], indexes: readonly number[]): number[] {
  if (kind === 'stacked') {
    return indexes.map((i) => series.reduce((sum, s) => sum + (s.values[i] ?? 0), 0));
  }
  return series.flatMap((s) =>
    indexes.flatMap((i) => {
      const v = s.values[i];
      return v == null ? [] : [v];
    })
  );
}

export function Chart(props: ChartProps) {
  const { kind, categories, format, label, empty, none } = props;
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const entries = legendEntries({ series: props.series, steps: props.steps, bands: props.bands });
  const toggle = (name: string) => {
    const next = new Set(off);
    if (!next.delete(name)) next.add(name);
    setOff(next);
  };
  const series = props.series.filter((s) => !off.has(s.name));
  const steps = props.steps && !off.has(props.steps.name) ? props.steps : undefined;
  const bands = (props.bands ?? []).filter((b) => !off.has(b.name));
  const { t, i18n } = useTranslation();
  const ref = useRef<HTMLElement>(null);
  const width = useWidth(ref, props.width);
  const measure = useMeasure(ref);
  const clip = useId().replace(/:/g, '');
  const [own, setOwn] = useState<number | null>(null);
  const [held, setHeld] = useState<[number, number] | null>(null);
  const [tabled, setTabled] = useState(false);
  const shared = props.at !== undefined;
  const heldAt = shared ? (props.at ?? null) : own;
  const setAt = (next: number | null) => {
    if (!shared) setOwn(next);
    props.onAt?.(next);
  };
  const count = categories.length;
  const band = kind === 'bar' || kind === 'stacked';
  const xs = props.x?.values ?? categories.map((_, i) => i);
  const finite = xs.filter(Number.isFinite);
  const full: [number, number] = finite.length
    ? [Math.min(...finite), Math.max(...finite)]
    : [0, Math.max(0, count - 1)];
  const holdsPoint = (range: [number, number]) =>
    xs.some((value) => value >= range[0] && value <= range[1]);
  // A zoom held over data that has since changed may cover none of it; that view is the whole.
  const zoom = !band && held && holdsPoint(held) ? held : null;
  const setZoom = (next: [number, number] | null) => {
    if (next === null || holdsPoint(next)) setHeld(next);
  };
  const domain = zoom ?? full;
  const visible = (band ? categories.map((_, i) => i) : xs.map((_, i) => i)).filter(
    (i) => band || ((xs[i] ?? NaN) >= domain[0] && (xs[i] ?? NaN) <= domain[1])
  );
  // A cursor outside the view, such as a position shared from another chart, draws nothing.
  const at = heldAt !== null && visible.includes(heldAt) ? heldAt : null;
  const curvePoints = (props.curveBand?.points ?? []).filter(
    (p) => p.time >= domain[0] && p.time <= domain[1]
  );
  const values = [
    ...axisValues(kind, series, visible),
    ...curvePoints.flatMap((p) => [p.lower, p.upper]),
  ];
  // Whether the chart has anything to draw does not change with the view or the legend.
  const hasData =
    count > 0 &&
    (axisValues(
      kind,
      props.series,
      categories.map((_, i) => i)
    ).length > 0 ||
      (props.curveBand?.points.length ?? 0) > 0);
  const axis = valueAxis(values, kind !== 'line' && kind !== 'scatter', 4, props.unit);
  const tickFormat = tickWriter(props.unit, axis.ticks, format);
  const margins = chartMargins({
    yLabels: axis.ticks.map(tickFormat),
    measure,
    xTitle: Boolean(props.xTitle),
    yTitle: Boolean(props.yTitle),
  });
  const height = drawingHeight(width, margins, props.height);
  const box = plotBox(width, height, margins);
  const xScale = linearX(domain, box.left, box.right);
  const x = (i: number) => (band ? xOfIndex(i, count, true, box) : xScale.position(xs[i] ?? NaN));

  const brush = useBrush(xScale, !band && count > 1, (next) => {
    if (!holdsPoint(next)) return;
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
    if (!holdsPoint(next)) return;
    setZoom(next);
    props.onRange?.(indexRange(xs, next[0], next[1]));
  };
  const cursor = at === null ? null : visible.indexOf(at);
  const keys = useChartKeys({
    at: cursor,
    setAt: (next) => setAt(next === null ? null : (visible[next] ?? null)),
    count: visible.length,
    onReset: reset,
    ...(band
      ? {}
      : {
          onZoomIn: () => zoomTo(zoomIn(domain)),
          onZoomOut: () => zoomTo(zoomOut(domain, full)),
          onZoom: (r: IndexRange) =>
            zoomTo([xs[visible[r.from] ?? NaN] ?? NaN, xs[visible[r.to] ?? NaN] ?? NaN]),
        }),
    ...(props.onPick
      ? {
          onPick: (next: number) => {
            const index = visible[next];
            if (index !== undefined) props.onPick?.(index);
          },
        }
      : {}),
  });

  const table = chartTable(
    [
      props.xTitle ?? t('connectPage.chart.rowLabel'),
      ...props.series.map((s) => (s.unit ? `${s.name} (${s.unit})` : s.name)),
    ],
    visible,
    (i) => [
      categories[i] ?? '',
      ...props.series.map((s) => {
        const v = s.values[i];
        return v == null ? null : format(v);
      }),
    ]
  );
  const firstShown = visible[0];
  const lastShown = visible[visible.length - 1];
  const zoomedTo =
    zoom !== null && firstShown !== undefined && lastShown !== undefined
      ? `${categories[firstShown] ?? ''} ${categories[lastShown] ?? ''}`
      : null;
  const menu = {
    table,
    names: props.exportAs ?? [label],
    zoomedTo,
    frame: ref,
    tabled,
    onTabled: setTabled,
    ...(band
      ? {}
      : {
          onZoomIn: () => zoomTo(zoomIn(domain)),
          onZoomOut: () => zoomTo(zoomOut(domain, full)),
        }),
  };

  if (!hasData)
    return <ChartEmpty title={empty} {...(props.emptyNote ? { note: props.emptyNote } : {})} />;

  const indexAt = (px: number) =>
    band ? indexAtPointer(px, count, true, box) : nearestIndex(xs, xScale.value(px));
  const pixelOf = (event: PointerEvent<SVGSVGElement>) =>
    event.clientX - event.currentTarget.getBoundingClientRect().left;

  /** The visible dot nearest a pointer position and close enough to mean it, by both axes. */
  const nearestDot = (px: number, py: number): number | null => {
    let best: number | null = null;
    let bestDistance = DOT_REACH * DOT_REACH;
    for (const s of series) {
      for (const i of visible) {
        const v = s.values[i];
        if (v == null) continue;
        const distance = (x(i) - px) ** 2 + (yOf(v, axis, box) - py) ** 2;
        if (distance <= bestDistance) {
          best = i;
          bestDistance = distance;
        }
      }
    }
    return best;
  };

  const labelled = props.tickLabels
    ? visible.filter((i) => props.tickLabels?.[i] != null)
    : visible;
  const ticks = props.x
    ? xAxisTicks({
        kind: props.x.kind,
        domain,
        box,
        measure,
        width,
        ...(props.x.format ? { format: props.x.format } : {}),
        locale: props.x.locale ?? i18n.language,
      })
    : categoryTicks(
        labelled.map((i) => props.tickLabels?.[i] ?? categories[i] ?? ''),
        labelled.map(x),
        width,
        measure,
        box.left
      );

  const baseline = yOf(Math.max(axis.low, 0), axis, box);
  const bandWidth = ((box.right - box.left) / Math.max(count, 1)) * 0.7;
  const points = (s: Series) =>
    visible.flatMap((i) => {
      const v = s.values[i];
      return v == null ? [] : [{ x: x(i), y: yOf(v, axis, box) }];
    });
  const stackedBase = (i: number, upTo: number) =>
    series.slice(0, upTo).reduce((sum, s) => sum + (s.values[i] ?? 0), 0);

  const trend = kind === 'scatter' ? (props.trend ?? null) : null;
  const trendY = (t: NonNullable<typeof trend>, value: number, offset: number) => {
    const y = yOf(t.intercept + t.slope * value + offset, axis, box);
    return Math.min(box.bottom, Math.max(box.top, y));
  };

  const backdrop = props.backdrop ?? null;
  const ground = backdrop && at !== null && !band ? backdropAt(backdrop, xs[at] ?? NaN) : null;
  const groundLine =
    backdrop && ground !== null ? [`${backdrop.name} ${backdrop.format(ground)}`] : [];
  const readout =
    at === null
      ? ' '
      : [
          categories[at],
          ...series.map((s) => `${s.name} ${s.values[at] == null ? none : format(s.values[at])}`),
          ...groundLine,
        ].join(' · ');

  const tipLines =
    at === null || brush.drag
      ? []
      : [
          categories[at] ?? '',
          ...series.map((s) => `${s.name} ${s.values[at] == null ? none : format(s.values[at])}`),
          ...groundLine,
        ];
  const profile = backdrop && !band ? backdropPaths(backdrop, xScale.position, box) : null;
  const tipX = at === null ? 0 : x(at);

  const dragLeft = brush.drag ? Math.min(brush.drag.from, brush.drag.to) : 0;
  const dragRight = brush.drag ? Math.max(brush.drag.from, brush.drag.to) : 0;

  return (
    <figure className="chart" ref={ref}>
      <ChartToolbar
        zoomed={zoom !== null}
        resetLabel={props.resetLabel}
        onReset={reset}
        data={menu}
      />
      {showsLegend(entries, kind === 'stacked') ? (
        <ChipGroup label={t('connectPage.chart.legend')}>
          {entries.map((entry) => (
            <Chip
              key={entry.name}
              selected={!off.has(entry.name)}
              onToggle={() => toggle(entry.name)}
            >
              <span className="swatch" style={{ background: entry.colour }} aria-hidden="true" />
              {entry.name}
            </Chip>
          ))}
        </ChipGroup>
      ) : null}
      {tabled ? (
        <ChartTableView table={table} label={label} />
      ) : (
        <>
          <svg
            width={width}
            height={height}
            viewBox={`0 0 ${width} ${height}`}
            fontSize={TEXT_PX}
            role="group"
            aria-label={label}
            tabIndex={0}
            onPointerDown={(event) => {
              if (event.button !== 0 || band) return;
              event.currentTarget.setPointerCapture?.(event.pointerId);
              brush.start(pixelOf(event));
            }}
            onPointerMove={(event) => {
              const px = pixelOf(event);
              if (brush.drag) brush.move(px);
              else setAt(indexAt(px));
            }}
            onPointerUp={(event) => {
              const brushed = brush.end();
              if (brushed || !props.onPick) return;
              if (kind === 'line') {
                const picked = indexAt(pixelOf(event));
                if (picked !== null) props.onPick(picked);
              } else if (kind === 'scatter') {
                const rect = event.currentTarget.getBoundingClientRect();
                const picked = nearestDot(event.clientX - rect.left, event.clientY - rect.top);
                if (picked !== null) props.onPick(picked);
              }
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
                <rect
                  x={box.left}
                  y={box.top}
                  width={box.right - box.left}
                  height={box.bottom - box.top}
                />
              </clipPath>
            </defs>
            <ValueGrid
              axis={axis}
              box={box}
              format={tickFormat}
              title={props.yTitle}
              width={width}
              measure={measure}
            />
            <XAxisRow ticks={ticks} box={box} title={props.xTitle} measure={measure} />
            <g clipPath={`url(#${clip})`}>
              {profile ? (
                <g className="profile" aria-hidden="true">
                  {profile.fills.map((fill) => (
                    <path key={fill.key} className="profile-run" d={fill.d} fill={fill.colour} />
                  ))}
                  <path className="profile-line" d={profile.outline} fill="none" />
                </g>
              ) : null}
              {bands.flatMap((b) => {
                const top = yOf(Math.min(b.to, axis.high), axis, box);
                const bottom = yOf(Math.max(b.from, axis.low), axis, box);
                return bottom > top
                  ? [
                      <rect
                        key={b.name}
                        className="form-band"
                        x={box.left}
                        width={box.right - box.left}
                        y={top}
                        height={bottom - top}
                        fill={b.colour}
                      />,
                    ]
                  : [];
              })}
              {trend ? (
                <>
                  <path
                    className="trend-band"
                    d={`M${xScale.position(domain[0])} ${trendY(trend, domain[0], trend.spread)}L${xScale.position(domain[1])} ${trendY(trend, domain[1], trend.spread)}L${xScale.position(domain[1])} ${trendY(trend, domain[1], -trend.spread)}L${xScale.position(domain[0])} ${trendY(trend, domain[0], -trend.spread)}Z`}
                  />
                  <line
                    className="trend-line"
                    x1={xScale.position(domain[0])}
                    x2={xScale.position(domain[1])}
                    y1={trendY(trend, domain[0], 0)}
                    y2={trendY(trend, domain[1], 0)}
                  />
                </>
              ) : null}
              {curvePoints.length > 0 ? (
                <>
                  <path
                    className="curve-band"
                    d={bandSvgPath(
                      curvePoints.map((p) => ({
                        x: xScale.position(p.time),
                        y: yOf(p.upper, axis, box),
                      })),
                      curvePoints.map((p) => ({
                        x: xScale.position(p.time),
                        y: yOf(p.lower, axis, box),
                      }))
                    )}
                  />
                  <path
                    className="curve-line"
                    fill="none"
                    d={polylineSvgPath(
                      curvePoints.map((p) => ({
                        x: xScale.position(p.time),
                        y: yOf(p.value, axis, box),
                      }))
                    )}
                  />
                </>
              ) : null}
              {steps && steps.points.length > 0 ? (
                <path
                  className="mark-line mark-steps"
                  d={stepPath(steps.points, xScale, domain[1], axis, box)}
                  fill="none"
                  stroke={steps.colour}
                />
              ) : null}
              {props.marks?.points.map(([x, value]) => (
                <circle
                  key={`${x}-${value}`}
                  className="mark-point"
                  cx={xScale.position(x)}
                  cy={yOf(value, axis, box)}
                  r={4}
                  fill={props.marks?.colour}
                />
              ))}
              {kind === 'area'
                ? series.map((s) => {
                    const d = curveAreaSvg(points(s), baseline, 'monotone');
                    return d ? (
                      <path key={s.name} className="mark-area" d={d} fill={s.colour} />
                    ) : null;
                  })
                : null}
              {kind === 'line' || kind === 'area'
                ? series.map((s) => {
                    const pts = points(s);
                    const d =
                      pts.length > 40
                        ? polylineSvgPath(pts)
                        : (curveLineSvg(pts, 'monotone') ?? polylineSvgPath(pts));
                    return (
                      <path
                        key={s.id ?? s.name}
                        className="mark-line"
                        data-series={s.id}
                        d={d}
                        fill="none"
                        stroke={s.colour}
                      />
                    );
                  })
                : null}
              {kind === 'bar'
                ? series.flatMap((s, n) =>
                    s.values.map((v, i) => {
                      if (v === null) return null;
                      const barWidth = bandWidth / series.length;
                      const top = Math.min(yOf(v, axis, box), baseline);
                      return (
                        <rect
                          key={`${s.name}-${i}`}
                          className="mark-bar"
                          x={x(i) - bandWidth / 2 + n * barWidth}
                          y={top}
                          width={Math.max(barWidth - 1, 1)}
                          height={Math.abs(yOf(v, axis, box) - baseline)}
                          fill={s.colour}
                          onClick={() => props.onPick?.(i)}
                        />
                      );
                    })
                  )
                : null}
              {kind === 'stacked'
                ? series.flatMap((s, n) =>
                    s.values.map((v, i) => {
                      if (!v) return null;
                      const below = stackedBase(i, n);
                      return (
                        <rect
                          key={`${s.name}-${i}`}
                          className="mark-bar"
                          x={x(i) - bandWidth / 2}
                          y={yOf(below + v, axis, box)}
                          width={bandWidth}
                          height={yOf(below, axis, box) - yOf(below + v, axis, box)}
                          fill={s.colour}
                          onClick={() => props.onPick?.(i)}
                        />
                      );
                    })
                  )
                : null}
              {kind === 'scatter'
                ? series.flatMap((s) =>
                    visible.map((i) => {
                      const v = s.values[i];
                      return v == null ? null : (
                        <circle
                          key={`${s.name}-${i}`}
                          className={i === props.picked ? 'mark-dot picked' : 'mark-dot'}
                          cx={x(i)}
                          cy={yOf(v, axis, box)}
                          r={5}
                          fill={s.colour}
                        />
                      );
                    })
                  )
                : null}
            </g>
            {at === null ? null : (
              <line className="crosshair" x1={x(at)} x2={x(at)} y1={box.top} y2={box.bottom} />
            )}
            {at === null || band
              ? null
              : series.map((s) => {
                  const v = s.values[at];
                  return v == null ? null : (
                    <circle
                      key={s.name}
                      className="crosshair-dot"
                      cx={x(at)}
                      cy={yOf(v, axis, box)}
                      r={4}
                      fill={s.colour}
                    />
                  );
                })}
            {keys.range && !band ? (
              <rect
                className="brush"
                x={x(visible[keys.range.from] ?? 0)}
                y={box.top}
                width={x(visible[keys.range.to] ?? 0) - x(visible[keys.range.from] ?? 0)}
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
            lines={tipLines}
            x={tipX}
            left={box.left}
            right={box.right}
            top={box.top}
            measure={measure}
          />
          <Readout text={readout} />
        </>
      )}
    </figure>
  );
}
