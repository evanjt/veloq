// A calendar heatmap: one strip of up to 53 week columns, Monday on the top row,
// a month label over each month's first week and a shade per day for its
// intensity bracket. A pointer or the arrow keys read a day out and Enter or a
// click picks it.

import { useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { ChartEmpty, type EmptyNote } from './ChartEmpty';

import {
  CALENDAR_GAP as GAP,
  CALENDAR_WEEKDAY_ROOM as WEEKDAY_ROOM,
  TEXT_PX,
  calendarCellSize,
  calendarLayout,
  type CalendarCell,
  fitText,
} from './scale';
import { useMeasure, useWidth } from './useSize';

export type CalendarDay = { date: string; intensity: number };

export type CalendarProps = {
  days: readonly CalendarDay[];
  /** The readout's text for a day. */
  dayText: (date: string) => string;
  /** Called with a day's date when it is clicked or chosen with Enter. */
  onPick?: (date: string) => void;
  /** How many week columns the strip draws, counted back from the newest day; 53 if unset. */
  weeks?: number;
  /** The words at the two ends of the intensity legend; the legend is left out if unset. */
  legend?: { less: string; more: string };
  label: string;
  empty: string;
  /** The cause of the empty state and an action that would fill it. */
  emptyNote?: EmptyNote;
  locale?: string;
  /** Draws at this width rather than measuring one; for a drawing made without a browser. */
  width?: number;
};

const WEEKDAYS = [0, 2, 4];

const CALENDAR_WEEKS = 53;
const LEVELS = [0, 1, 2, 3, 4];

/** Room the legend's first word takes before its swatches, in pixels. */
const legendRoom = (text: string) => text.length * 6 + 6;

/** The days in the last `weeks` week columns, in date order. */
function lastWeeks(days: readonly CalendarDay[], weeks: number): CalendarDay[] {
  const sorted = [...days].sort((a, b) => (a.date < b.date ? -1 : 1));
  const last = sorted[sorted.length - 1];
  if (!last) return [];
  const cells = calendarLayout(sorted.map((day) => day.date));
  const lastColumn = Math.max(...cells.map((cell) => cell.column));
  return sorted.filter((_, i) => lastColumn - (cells[i]?.column ?? 0) < weeks);
}

const addDays = (date: string, n: number) =>
  new Date(Date.parse(date) + n * 86_400_000).toISOString().slice(0, 10);

export function Calendar(props: CalendarProps) {
  const ref = useRef<HTMLElement>(null);
  const width = useWidth(ref, props.width);
  const measure = useMeasure(ref);
  const { i18n } = useTranslation();
  const locale = props.locale ?? i18n.language;
  const [at, setAt] = useState<string | null>(null);
  const held = new Set(props.days.map((day) => day.date));
  if (props.days.length === 0)
    return (
      <ChartEmpty title={props.empty} {...(props.emptyNote ? { note: props.emptyNote } : {})} />
    );

  const key = (event: KeyboardEvent<SVGSVGElement>) => {
    const step: Record<string, number> = {
      ArrowLeft: -7,
      ArrowRight: 7,
      ArrowUp: -1,
      ArrowDown: 1,
    };
    if (event.key === 'Escape') setAt(null);
    if (event.key === 'Enter' && at) props.onPick?.(at);
    const n = step[event.key];
    if (n === undefined) return;
    event.preventDefault();
    const from = at ?? props.days[props.days.length - 1]?.date ?? '';
    const next = addDays(from, n);
    if (held.has(next)) setAt(next);
  };
  const month = new Intl.DateTimeFormat(locale, {
    month: 'short',
    timeZone: 'UTC',
  });
  const weekday = new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    timeZone: 'UTC',
  });

  const shown = lastWeeks(props.days, props.weeks ?? CALENDAR_WEEKS);
  const intensity = new Map(shown.map((day) => [day.date, day.intensity]));
  const cells = calendarLayout(shown.map((day) => day.date));
  const columns = Math.max(...cells.map((c) => c.column)) + 1;
  const size = calendarCellSize(width, [columns]);
  const pitch = size + GAP;
  const top = TEXT_PX * 2 + 4;
  const drawingWidth = WEEKDAY_ROOM + columns * pitch;
  const legendTop = top + 7 * pitch + 6;
  const drawingHeight = props.legend ? legendTop + size + 4 : top + 7 * pitch;
  const monthOf = (date: string) => new Date(Date.parse(date)).getUTCMonth();
  const labelled = cells.reduce<CalendarCell[]>((held, cell) => {
    const previous = held[held.length - 1];
    if (!previous || (cell.row === 0 && monthOf(cell.date) !== monthOf(previous.date))) {
      held.push(cell);
    }
    return held;
  }, []);

  return (
    <figure className="chart calendar" ref={ref}>
      <svg
        width={drawingWidth}
        height={drawingHeight}
        viewBox={`0 0 ${drawingWidth} ${drawingHeight}`}
        fontSize={TEXT_PX}
        role="group"
        aria-label={props.label}
        tabIndex={0}
        onKeyDown={key}
        onPointerLeave={() => setAt(null)}
      >
        <g className="axis">
          {labelled.map((cell) => {
            const left = WEEKDAY_ROOM + cell.column * pitch;
            return (
              <text key={cell.date} x={left} y={top - 6} textAnchor="start">
                {fitText(month.format(Date.parse(cell.date)), drawingWidth - left, measure)}
              </text>
            );
          })}
          {WEEKDAYS.map((row) => (
            <text key={row} x={0} y={top + row * pitch + size - 1} textAnchor="start">
              {weekday.format(Date.UTC(2024, 0, 1 + row))}
            </text>
          ))}
          {props.legend ? (
            <>
              <text x={0} y={legendTop + size - 1} textAnchor="start">
                {props.legend.less}
              </text>
              <text
                x={WEEKDAY_ROOM + (LEVELS.length + 1) * pitch + legendRoom(props.legend.less)}
                y={legendTop + size - 1}
                textAnchor="start"
              >
                {props.legend.more}
              </text>
            </>
          ) : null}
        </g>
        {cells.map((cell) => (
          <rect
            key={cell.date}
            className={`day level-${Math.min(4, Math.max(0, intensity.get(cell.date) ?? 0))}${cell.date === at ? ' active' : ''}`}
            x={WEEKDAY_ROOM + cell.column * pitch}
            y={top + cell.row * pitch}
            width={size}
            height={size}
            onPointerEnter={() => setAt(cell.date)}
            onClick={() => props.onPick?.(cell.date)}
          />
        ))}
        {props.legend
          ? LEVELS.map((level) => (
              <rect
                key={level}
                className={`legend-swatch day level-${level}`}
                x={WEEKDAY_ROOM + legendRoom(props.legend?.less ?? '') + level * pitch}
                y={legendTop}
                width={size}
                height={size}
              />
            ))
          : null}
      </svg>
      <p className="readout" aria-live="polite">
        {at ? props.dayText(at) : ' '}
      </p>
    </figure>
  );
}
