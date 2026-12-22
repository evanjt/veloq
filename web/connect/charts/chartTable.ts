// The figures behind a chart as rows, once, so the table a chart shows, the CSV it saves and the
// names of its files all come from one place. A chart builds a `ChartTable` from the values it was
// given, written as its readout writes them; nothing here reads a value again.

import type { Column } from '../ui/DataTable';
import { tableCsv, tableFileName } from '../ui/tableCsv';

/** A header row and the rows under it, every cell the text the readout shows; a gap is ''. */
export type ChartTable = {
  head: readonly string[];
  rows: readonly (readonly string[])[];
};

/** One row for each index, in the order given; a null cell is a gap and is written empty. */
export function chartTable(
  head: readonly string[],
  indexes: readonly number[],
  cells: (index: number) => readonly (string | null)[]
): ChartTable {
  return { head, rows: indexes.map((i) => cells(i).map((cell) => cell ?? '')) };
}

/** A row of the table with its place, which keys it in the kit's data table. */
export type ChartRow = { n: number; cells: readonly string[] };

export const chartRows = (table: ChartTable): ChartRow[] =>
  table.rows.map((cells, n) => ({ n, cells }));

/** The table's columns, for the kit's data table and for its CSV; the first is the row's label. */
export function chartColumns(table: ChartTable): Column<ChartRow>[] {
  return table.head.map((header, n) => ({
    key: String(n),
    header,
    label: header,
    numeric: n > 0,
    freeText: n === 0,
    cell: (row) => row.cells[n] ?? '',
  }));
}

/** The table as RFC 4180 text: the header, then a line for each row. */
export function chartCsv(table: ChartTable): string {
  return tableCsv(chartColumns(table), chartRows(table), []);
}

/**
 * The name of a file a chart saves: the page and the period, then `zoomed` and the range when the
 * chart was zoomed, so a file of part of the figures never passes for all of them.
 */
export function chartFileName(
  extension: 'csv' | 'png',
  parts: readonly (string | null | undefined)[],
  zoomed: string | null
): string {
  const name = tableFileName(...parts, zoomed === null ? null : 'zoomed', zoomed);
  return `${name.slice(0, -'.csv'.length)}.${extension}`;
}
