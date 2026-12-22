// A table as CSV, pure so the table's save action and a test write the same text. The rows are
// the ones the table was given, in the order it shows them, and the columns are the ones it shows.

import type { Column } from './DataTable';

/** One field as RFC 4180 writes it: quoted when it holds a comma, a quote or a line break. */
export function csvField(text: string): string {
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * Free text as a spreadsheet reads it: one that starts with `=`, `+`, `-`, `@`, a tab or a carriage
 * return gets an apostrophe before it, so the cell shows the text rather than running it as a
 * formula. Only text a person may have written goes through this; a signed figure stays a figure.
 */
export function formulaSafe(text: string): string {
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

/** A column's name in the header: its chooser label, else its header when that is text. */
function headText<Row>(column: Column<Row>): string {
  if (column.label !== undefined) return column.label;
  const { header } = column;
  return typeof header === 'string' || typeof header === 'number' ? String(header) : column.key;
}

/**
 * A cell's text: the column's `text` when it gives one, else the cell itself when it is text or
 * a number, else nothing, so a node without a text form is written as an empty field. A column
 * marked `freeText` has its text passed through `formulaSafe`.
 */
function cellText<Row>(column: Column<Row>, row: Row): string {
  let text = '';
  if (column.text) {
    text = column.text(row);
  } else {
    const content = column.cell(row);
    if (typeof content === 'string' || typeof content === 'number') text = String(content);
  }
  return column.freeText ? formulaSafe(text) : text;
}

/**
 * The table as CSV: a header row of the shown columns' names, then one line per row in the order
 * given. Lines end in CRLF, as RFC 4180 writes them, and an empty table is the header alone.
 */
export function tableCsv<Row>(
  columns: readonly Column<Row>[],
  rows: readonly Row[],
  hidden: readonly string[]
): string {
  const shown = columns.filter((column) => !hidden.includes(column.key));
  const lines = [
    shown.map((column) => csvField(headText(column))),
    ...rows.map((row) => shown.map((column) => csvField(cellText(column, row)))),
  ];
  return lines.map((line) => `${line.join(',')}\r\n`).join('');
}

/**
 * The file a table saves as: its parts in lower case, each run of characters that are not letters
 * or digits folded to a hyphen, the empty parts dropped, and `.csv` after.
 */
export function tableFileName(...parts: (string | null | undefined)[]): string {
  const slugs = parts
    .map((part) =>
      (part ?? '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, '-')
        .replace(/^-|-$/g, '')
    )
    .filter((slug) => slug !== '');
  return `${slugs.join('-')}.csv`;
}
