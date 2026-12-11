// Several windows of one curve on a log axis, one line each in its compare colour. The crosshair
// snaps to a duration or distance any window holds and the readout lists every window there. Left
// and right move the crosshair, up and down move between windows, and Enter or a click on a line
// picks the activity behind the figure under it.

import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

import { polylineSvgPath } from "@/shared/charts/svgPath";

import { ChartEmpty } from "./ChartEmpty";
import { ValueGrid, XAxisRow } from "./Axes";
import {
  TEXT_PX,
  categoryTicks,
  chartMargins,
  drawingHeight,
  logTicks,
  logX,
  nearestIndex,
  plotBox,
  tickWriter,
  valueAxis,
  yOf,
  type AxisUnit,
} from "./scale";
import { Readout, Tooltip } from "./Tooltip";
import { useMeasure, useWidth } from "./useSize";
import { figuresAt, positionsOf, type Line } from "../curves";

export type SetLine = Line & {
  key: string;
  label: string;
  colour: string;
  /** A window the legend has switched off draws nothing and is not stepped to. */
  hidden: boolean;
};

export type CurveSetProps = {
  lines: readonly SetLine[];
  xTicks: readonly number[];
  xFormat: (value: number) => string;
  yFormat: (value: number) => string;
  yUnit?: AxisUnit;
  xTitle: string;
  yTitle: string;
  label: string;
  empty: string;
  width?: number;
  height?: number;
  /** Runs with the activity behind the figure a click or Enter picked. */
  onPick: (activityId: string) => void;
  /** Runs when the crosshair moves to a position, or leaves with null. */
  onAt?: (x: number | null) => void;
};

export function CurveSet(props: CurveSetProps) {
  const ref = useRef<HTMLElement>(null);
  const width = useWidth(ref, props.width);
  const measure = useMeasure(ref);
  const [at, setAt] = useState<number | null>(null);
  const [active, setActive] = useState(0);
  const shown = props.lines.filter(
    (line) => !line.hidden && line.xs.length > 0,
  );
  const xs = positionsOf(shown);
  const all = shown.flatMap((line) =>
    line.ys.filter((y) => Number.isFinite(y)),
  );
  const move = (next: number | null) => {
    setAt(next);
    props.onAt?.(next === null ? null : (xs[next] ?? null));
  };
  if (xs.length < 2 || all.length === 0)
    return <ChartEmpty title={props.empty} />;

  const axis = valueAxis(all, false, 4, props.yUnit);
  const yTick = tickWriter(props.yUnit, axis.ticks, props.yFormat);
  const margins = chartMargins({
    yLabels: axis.ticks.map(yTick),
    measure,
    xTitle: true,
    yTitle: true,
  });
  const height = drawingHeight(width, margins, props.height);
  const box = plotBox(width, height, margins);
  const first = xs[0] ?? 1;
  const last = xs[xs.length - 1] ?? 1;
  const xScale = logX([first, last], box.left, box.right);
  const tickValues = logTicks([first, last], props.xTicks);
  const ticks = categoryTicks(
    tickValues.map(props.xFormat),
    tickValues.map(xScale.position),
    width,
    measure,
    box.left,
  );
  const here = at === null ? null : (xs[at] ?? null);
  const figures = here === null ? [] : figuresAt(shown, here);
  const current = Math.min(active, shown.length - 1);
  const pickAt = (line: number) => {
    const id = figures[line]?.activityId;
    if (id) props.onPick(id);
  };
  const pixelOf = (event: PointerEvent<SVGSVGElement>) =>
    event.clientX - event.currentTarget.getBoundingClientRect().left;
  const onKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    const step =
      event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step !== 0) {
      event.preventDefault();
      const from = at ?? (step > 0 ? -1 : xs.length);
      move(Math.min(xs.length - 1, Math.max(0, from + step)));
    } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      const next = current + (event.key === "ArrowDown" ? 1 : -1);
      setActive(Math.min(shown.length - 1, Math.max(0, next)));
    } else if (event.key === "Enter" && here !== null) {
      event.preventDefault();
      pickAt(current);
    } else if (event.key === "Escape") move(null);
  };
  const text =
    here === null
      ? " "
      : `${props.xFormat(here)}: ${shown
          .map(
            (line, i) =>
              `${line.label} ${figures[i] ? props.yFormat(figures[i].y) : "–"}`,
          )
          .join(", ")}`;
  const tooltip =
    here === null
      ? []
      : shown.flatMap((line, i) => {
          const figure = figures[i];
          return figure ? [`${line.label}: ${props.yFormat(figure.y)}`] : [];
        });
  const cursorX = here === null ? 0 : xScale.position(here);
  return (
    <figure
      className="chart curve curve-set"
      ref={ref}
      data-position={here ?? undefined}
    >
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        fontSize={TEXT_PX}
        role="group"
        aria-label={props.label}
        tabIndex={0}
        onPointerMove={(event) =>
          move(
            nearestIndex(
              xs.map((x) => xScale.position(x)),
              pixelOf(event),
            ),
          )
        }
        onPointerLeave={() => move(null)}
        onKeyDown={onKeyDown}
        onBlur={() => move(null)}
      >
        <ValueGrid
          axis={axis}
          box={box}
          format={yTick}
          title={props.yTitle}
          width={width}
          measure={measure}
        />
        <XAxisRow
          ticks={ticks}
          box={box}
          title={props.xTitle}
          measure={measure}
        />
        {shown.map((line, i) => {
          const points = line.xs.flatMap((x, n) => {
            const y = line.ys[n];
            return y !== undefined && Number.isFinite(y)
              ? [{ x: xScale.position(x), y: yOf(y, axis, box) }]
              : [];
          });
          return (
            <path
              key={line.key}
              className="mark-line"
              data-window={line.key}
              data-active={i === current || undefined}
              d={polylineSvgPath(points)}
              fill="none"
              stroke={line.colour}
              onClick={() => pickAt(i)}
            />
          );
        })}
        {here !== null ? (
          <>
            <line
              className="crosshair"
              x1={cursorX}
              x2={cursorX}
              y1={box.top}
              y2={box.bottom}
            />
            {shown.map((line, i) => {
              const figure = figures[i];
              return figure ? (
                <circle
                  key={line.key}
                  className="crosshair-dot"
                  data-window={line.key}
                  cx={cursorX}
                  cy={yOf(figure.y, axis, box)}
                  r={i === current ? 5 : 3.5}
                  fill={line.colour}
                  onClick={() => pickAt(i)}
                />
              ) : null;
            })}
          </>
        ) : null}
      </svg>
      <Tooltip
        lines={tooltip}
        x={cursorX}
        left={box.left}
        right={box.right}
        top={box.top}
        measure={measure}
      />
      <Readout text={text} />
    </figure>
  );
}
