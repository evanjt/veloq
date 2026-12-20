/**
 * Where each day sits in the contribution heatmap.
 *
 * The grid draws the calendar weeks from the first day the device holds to the
 * week holding today, at most [`HEATMAP_WEEKS`] of them, newest column on the
 * right, one row per weekday with Monday at the top. The engine's fitness read
 * names that first day, so a library holding 90 days draws 13 weeks rather
 * than a year whose older weeks read as no training. A column is the Monday to Sunday
 * week every weekly total counts, from `getMonday`, so the grid and the weekly
 * charts agree on what a week held. The newest column is the week holding
 * today, so its days after today are not drawn.
 *
 * Every reader of the grid's interval takes it from [`heatmapLayout`]: the
 * engine read, the intensities, the header count and range, the month labels,
 * the January boundary and the scrub highlight. They used to work it out one
 * by one, and the read reached a day further back than the first cell.
 */

import { spacing } from '@/theme';
import { getMonday } from '@/shared/format/format';
import { formatLocalDate } from '@/shared/time/localDay';

/** The most weeks the grid draws, and the span it asks the engine for at most. */
export const HEATMAP_WEEKS = 52;
export const HEATMAP_CELL_SIZE = 10;
export const HEATMAP_CELL_GAP = spacing.xxs;
/** One column's width, cell and gap. */
export const HEATMAP_PITCH = HEATMAP_CELL_SIZE + HEATMAP_CELL_GAP;

/**
 * Columns a month label keeps clear before the next one. A short month name
 * at the label size is wider than one column, and wider still in some
 * languages, so a label one or two columns from the next would run into it.
 */
const LABEL_MIN_COLUMNS = 3;

/** A cell's top-left corner, in the grid's own coordinates. */
interface CellPosition {
  x: number;
  y: number;
}

/** One drawn day. */
interface HeatmapCell {
  /** Local calendar day, `YYYY-MM-DD`. */
  date: string;
  col: number;
  /** The weekday, Monday 0 and Sunday 6. */
  row: number;
}

/** A month name over the first column whose Monday falls in that month. */
interface HeatmapMonthLabel {
  col: number;
  /** The first day of the month, for formatting its name. */
  date: Date;
  /** 0 for January. */
  month: number;
  /** Set on January only: the year of every other column is pinned at the left. */
  year?: number | undefined;
}

export interface HeatmapLayout {
  /** The first drawn day, at local midnight. */
  first: Date;
  /** Today, at local midnight. */
  last: Date;
  /** The columns drawn, 1 to [`HEATMAP_WEEKS`]. */
  weeks: number;
  /** Every drawn day, oldest first. */
  cells: HeatmapCell[];
  monthLabels: HeatmapMonthLabel[];
  /** The cell holding a 1 January with December drawn before it, or null. */
  januaryBoundary: { col: number; row: number } | null;
}

/** Local midnight `days` after `from`, by the calendar rather than by 24 h. */
function addDays(from: Date, days: number): Date {
  return new Date(from.getFullYear(), from.getMonth(), from.getDate() + days);
}

/** The Monday that opens a column. */
function columnMonday(first: Date, col: number): Date {
  return addDays(first, col * 7);
}

/**
 * The grid from the week holding `firstDay` to the week holding `now`, at most
 * [`HEATMAP_WEEKS`] weeks; with no first day, the most it draws.
 */
export function heatmapLayout(now: Date, firstDay?: Date): HeatmapLayout {
  const last = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const newestMonday = getMonday(last);
  const weeks = firstDay ? weeksFrom(firstDay, newestMonday) : HEATMAP_WEEKS;
  const first = addDays(newestMonday, -(weeks - 1) * 7);

  const cells: HeatmapCell[] = [];
  let januaryBoundary: HeatmapLayout['januaryBoundary'] = null;
  for (let col = 0; col < weeks; col++) {
    for (let row = 0; row < 7; row++) {
      const date = addDays(first, col * 7 + row);
      if (date > last) break;
      if (date.getMonth() === 0 && date.getDate() === 1 && (col > 0 || row > 0)) {
        januaryBoundary = { col, row };
      }
      cells.push({ date: formatLocalDate(date), col, row });
    }
  }

  const monthLabels: HeatmapMonthLabel[] = [];
  for (let col = 0; col < weeks; col++) {
    const monday = columnMonday(first, col);
    const previous = col > 0 ? columnMonday(first, col - 1) : null;
    if (previous && previous.getMonth() === monday.getMonth()) continue;
    const month = monday.getMonth();
    monthLabels.push({
      col,
      date: new Date(monday.getFullYear(), month, 1),
      month,
      year: month === 0 ? monday.getFullYear() : undefined,
    });
  }
  // Column 0 always opens a label, whatever part of its month is left. When
  // the next month starts a column or two later the two would collide, and
  // the partial month is the one to drop.
  if (monthLabels.length > 1 && monthLabels[1].col - monthLabels[0].col < LABEL_MIN_COLUMNS) {
    monthLabels.shift();
  }

  return { first, last, weeks, cells, monthLabels, januaryBoundary };
}

/** The columns from the week holding `firstDay` to `newestMonday`'s, 1 to the cap. */
function weeksFrom(firstDay: Date, newestMonday: Date): number {
  const oldest = getMonday(firstDay);
  // Whole days by the calendar, rounded across a clock change.
  const days = Math.round(
    (Date.UTC(newestMonday.getFullYear(), newestMonday.getMonth(), newestMonday.getDate()) -
      Date.UTC(oldest.getFullYear(), oldest.getMonth(), oldest.getDate())) /
      86_400_000
  );
  return Math.max(1, Math.min(HEATMAP_WEEKS, Math.floor(days / 7) + 1));
}

/** The year a column belongs to, by the Monday that opens it. */
export function columnYear(layout: HeatmapLayout, col: number): number {
  const clamped = Math.max(0, Math.min(layout.weeks - 1, col));
  return columnMonday(layout.first, clamped).getFullYear();
}

/** A cell's top-left corner, for cells of `cellSize`. */
export function cellPosition(
  col: number,
  row: number,
  cellSize: number = HEATMAP_CELL_SIZE
): CellPosition {
  const pitch = cellSize + HEATMAP_CELL_GAP;
  return { x: col * pitch, y: row * pitch };
}

/**
 * Every day the grid draws, keyed by its local date, mapped to where it is
 * drawn. Built once alongside the intensities, so a scrub tick is one lookup.
 */
export function positionsOf(
  layout: HeatmapLayout,
  cellSize: number = HEATMAP_CELL_SIZE
): Map<string, CellPosition> {
  const positions = new Map<string, CellPosition>();
  for (const cell of layout.cells) {
    positions.set(cell.date, cellPosition(cell.col, cell.row, cellSize));
  }
  return positions;
}

/**
 * The day drawn at a point in the grid's own coordinates, or null outside the
 * grid and on the undrawn days after today. A cell owns the gap to its right
 * and below, so a finger dragged across the grid meets no dead strip.
 */
export function dateAt(
  layout: HeatmapLayout,
  x: number,
  y: number,
  cellSize: number = HEATMAP_CELL_SIZE
): string | null {
  if (x < 0 || y < 0) return null;
  const pitch = cellSize + HEATMAP_CELL_GAP;
  const col = Math.floor(x / pitch);
  const row = Math.floor(y / pitch);
  if (col >= layout.weeks || row >= 7) return null;
  return layout.cells[col * 7 + row]?.date ?? null;
}

/**
 * The index of the drawn day nearest a point in the grid's own coordinates,
 * given how many days it draws. A point on the undrawn days after today answers
 * the nearer of today and the same weekday a week before.
 */
export function nearestCell(dayCount: number, x: number, y: number, pitch: number): number {
  'worklet';
  const newest = dayCount - 1;
  const lastCol = Math.floor(newest / 7);
  const lastRow = newest % 7;
  const left = Math.min(Math.max(x / pitch, 0), lastCol + 1);
  const top = Math.min(Math.max(y / pitch, 0), 7);
  const col = Math.min(Math.floor(left), lastCol);
  const row = Math.min(Math.floor(top), 6);
  const index = col * 7 + row;
  if (index <= newest || lastCol === 0) return Math.min(index, newest);
  const toToday = Math.hypot(left - (lastCol + 0.5), top - (lastRow + 0.5));
  const toWeekBefore = Math.hypot(left - (lastCol - 0.5), top - (row + 0.5));
  return toToday <= toWeekBefore ? newest : index - 7;
}

/** A rectangle in the grid's own coordinates. */
interface GridRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * The ground under a run of drawn days, `from` to `to` by index: each cell and
 * half the gap round it, so neighbouring days meet and nothing between them
 * shows through. At most an opening week, the whole weeks and a closing week.
 */
export function runRects(from: number, to: number, cellSize: number): GridRect[] {
  if (from < 0 || to < from) return [];
  const pitch = cellSize + HEATMAP_CELL_GAP;
  const block = (col: number, cols: number, row: number, rows: number): GridRect => ({
    left: col * pitch - HEATMAP_CELL_GAP / 2,
    top: row * pitch - HEATMAP_CELL_GAP / 2,
    width: cols * pitch,
    height: rows * pitch,
  });
  const [firstCol, firstRow] = [Math.floor(from / 7), from % 7];
  const [lastCol, lastRow] = [Math.floor(to / 7), to % 7];
  if (firstCol === lastCol) return [block(firstCol, 1, firstRow, lastRow - firstRow + 1)];
  const whole = lastCol - firstCol - 1;
  return [
    block(firstCol, 1, firstRow, 7 - firstRow),
    ...(whole > 0 ? [block(firstCol + 1, whole, 0, 7)] : []),
    block(lastCol, 1, 0, lastRow + 1),
  ];
}
