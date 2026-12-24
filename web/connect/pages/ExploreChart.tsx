// The Explore page's plot: one dot per activity at its two values, coloured by sport family, the
// engine's line and band behind them, a drag that boxes the dots inside it and a click or Enter on
// a dot that opens it and Space on one that selects it, with the arrow keys stepping between dots.
// It places what the answer holds and works out no figure.

import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { type Box, type Point } from '../explore';
import { linearX, timeTicks, valueAxis, yOf, type Trend } from '../charts/scale';

const WIDTH = 720;
const HEIGHT = 380;
const MARGIN = { left: 64, right: 16, top: 12, bottom: 44 };
const BOX = {
  left: MARGIN.left,
  right: WIDTH - MARGIN.right,
  top: MARGIN.top,
  bottom: HEIGHT - MARGIN.bottom,
};

export type PlotProps = {
  points: readonly Point[];
  trend: Trend | null;
  /** The x axis is the start date, counted in milliseconds. */
  time: boolean;
  formatX: (value: number) => string;
  formatY: (value: number) => string;
  xTitle: string;
  yTitle: string;
  label: string;
  empty: string;
  locale: string;
  selected: readonly string[];
  hovered: string | null;
  onHover: (id: string | null) => void;
  onOpen: (id: string) => void;
  /** Space on a dot: adds it to the selection, or takes it out. */
  onToggle: (id: string) => void;
  /** A finished drag, in data units, and whether shift was held. */
  onBox: (box: Box, add: boolean) => void;
  /** A click on the empty plot. */
  onClear: () => void;
};

const colourOf = (family: string) => `var(--colour-sport-${family})`;

export function ExploreChart(props: PlotProps) {
  const { points } = props;
  const [drag, setDrag] = useState<{ from: [number, number]; to: [number, number] } | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const dotRefs = useRef(new Map<string, { focus?: () => void } | null>());
  if (points.length === 0) {
    return (
      <figure className="chart explore-chart" aria-label={props.label}>
        <p className="chart-empty">{props.empty}</p>
      </figure>
    );
  }
  const yAxis = valueAxis(
    points.map((p) => p.y),
    false
  );
  const xs = points.map((p) => p.x);
  const xAxis = valueAxis(xs, false);
  const xDomain: [number, number] = props.time
    ? [Math.min(...xs), Math.max(...xs)]
    : [xAxis.low, xAxis.high];
  const xScale = linearX(xDomain, BOX.left, BOX.right);
  const xTicks = props.time
    ? timeTicks(xDomain, 6, props.locale)
    : xAxis.ticks.map((value) => ({ value, label: props.formatX(value) }));
  const yValue = (pixel: number) =>
    yAxis.low + ((BOX.bottom - pixel) / (BOX.bottom - BOX.top)) * (yAxis.high - yAxis.low);

  const place = (event: PointerEvent): [number, number] => {
    const rect = (event.currentTarget as unknown as SVGSVGElement).getBoundingClientRect();
    return [
      ((event.clientX - rect.left) * WIDTH) / (rect.width || WIDTH),
      ((event.clientY - rect.top) * HEIGHT) / (rect.height || HEIGHT),
    ];
  };
  const finish = (event: PointerEvent) => {
    if (!drag) return;
    const to = place(event);
    const moved = Math.abs(to[0] - drag.from[0]) > 4 || Math.abs(to[1] - drag.from[1]) > 4;
    setDrag(null);
    if (!moved) {
      props.onClear();
      return;
    }
    props.onBox(
      {
        x0: xScale.value(drag.from[0]),
        x1: xScale.value(to[0]),
        y0: yValue(drag.from[1]),
        y1: yValue(to[1]),
      },
      event.shiftKey
    );
  };
  const line = props.trend;
  const at = (x: number, offset: number) =>
    yOf((line?.intercept ?? 0) + (line?.slope ?? 0) * x + offset, yAxis, BOX);
  const [d0, d1] = xDomain;
  // The dots in reading order, which is what the arrow keys step through; only the active one is
  // a tab stop, so a year of activities costs one Tab.
  const order = [...points].sort((a, b) => a.x - b.x || a.y - b.y).map((p) => p.id);
  const current = active !== null && order.includes(active) ? active : (order[0] ?? null);
  const moveTo = (index: number) => {
    const id = order[Math.max(0, Math.min(order.length - 1, index))];
    if (id === undefined) return;
    setActive(id);
    dotRefs.current.get(id)?.focus?.();
  };
  const keyOf = (id: string) => (event: KeyboardEvent) => {
    const at = order.indexOf(id);
    switch (event.key) {
      case 'Enter':
        event.preventDefault();
        props.onOpen(id);
        break;
      case ' ':
      case 'Spacebar':
        event.preventDefault();
        props.onToggle(id);
        break;
      case 'ArrowRight':
      case 'ArrowDown':
        event.preventDefault();
        moveTo(at + 1);
        break;
      case 'ArrowLeft':
      case 'ArrowUp':
        event.preventDefault();
        moveTo(at - 1);
        break;
      case 'Home':
        event.preventDefault();
        moveTo(0);
        break;
      case 'End':
        event.preventDefault();
        moveTo(order.length - 1);
        break;
    }
  };
  const describe = (p: Point) =>
    `${p.name}, ${props.xTitle} ${props.formatX(p.x)}, ${props.yTitle} ${props.formatY(p.y)}`;

  return (
    <figure className="chart explore-chart" aria-label={props.label}>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="group"
        aria-label={props.label}
        onPointerDown={(event) => {
          if ((event.target as { dataset?: { id?: string } }).dataset?.id) return;
          setDrag({ from: place(event), to: place(event) });
        }}
        onPointerMove={(event) => {
          if (drag) setDrag({ from: drag.from, to: place(event) });
        }}
        onPointerUp={finish}
        onPointerLeave={() => setDrag(null)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') props.onClear();
        }}
      >
        <rect
          className="plot"
          x={BOX.left}
          y={BOX.top}
          width={BOX.right - BOX.left}
          height={BOX.bottom - BOX.top}
          fill="none"
        />
        <g className="grid">
          {yAxis.ticks.map((tick) => (
            <line
              key={tick}
              x1={BOX.left}
              x2={BOX.right}
              y1={yOf(tick, yAxis, BOX)}
              y2={yOf(tick, yAxis, BOX)}
            />
          ))}
        </g>
        <g className="axis y-axis">
          {yAxis.ticks.map((tick) => (
            <text
              key={tick}
              x={BOX.left - 6}
              y={yOf(tick, yAxis, BOX)}
              dy="0.32em"
              textAnchor="end"
            >
              {props.formatY(tick)}
            </text>
          ))}
          <text className="title" x={BOX.left} y={BOX.top - 2} textAnchor="start">
            {props.yTitle}
          </text>
        </g>
        <g className="axis x-axis">
          {xTicks.map((tick) => (
            <text
              key={tick.value}
              x={xScale.position(tick.value)}
              y={BOX.bottom + 16}
              textAnchor="middle"
            >
              {tick.label}
            </text>
          ))}
          <text className="title" x={BOX.right} y={HEIGHT - 8} textAnchor="end">
            {props.xTitle}
          </text>
        </g>
        {line ? (
          <>
            <path
              className="trend-band"
              d={`M${xScale.position(d0)} ${at(d0, line.spread)}L${xScale.position(d1)} ${at(d1, line.spread)}L${xScale.position(d1)} ${at(d1, -line.spread)}L${xScale.position(d0)} ${at(d0, -line.spread)}Z`}
            />
            <line
              className="trend-line"
              x1={xScale.position(d0)}
              x2={xScale.position(d1)}
              y1={at(d0, 0)}
              y2={at(d1, 0)}
            />
          </>
        ) : null}
        <g>
          {points.map((p) => {
            const on = props.selected.includes(p.id);
            const hot = props.hovered === p.id;
            return (
              <circle
                key={p.id}
                data-id={p.id}
                className={`mark-dot${on ? ' picked' : ''}${hot ? ' hot' : ''}`}
                cx={xScale.position(p.x)}
                cy={yOf(p.y, yAxis, BOX)}
                r={hot ? 7 : 5}
                fill={colourOf(p.family)}
                ref={(node) => {
                  dotRefs.current.set(p.id, node as unknown as { focus?: () => void } | null);
                }}
                tabIndex={current === p.id ? 0 : -1}
                role="button"
                aria-label={describe(p)}
                aria-pressed={on}
                onClick={() => props.onOpen(p.id)}
                onKeyDown={keyOf(p.id)}
                onPointerEnter={() => props.onHover(p.id)}
                onPointerLeave={() => props.onHover(null)}
                onFocus={() => {
                  setActive(p.id);
                  props.onHover(p.id);
                }}
                onBlur={() => props.onHover(null)}
              />
            );
          })}
        </g>
        {drag ? (
          <rect
            className="brush"
            x={Math.min(drag.from[0], drag.to[0])}
            y={Math.min(drag.from[1], drag.to[1])}
            width={Math.abs(drag.to[0] - drag.from[0])}
            height={Math.abs(drag.to[1] - drag.from[1])}
          />
        ) : null}
      </svg>
    </figure>
  );
}
