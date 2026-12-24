/**
 * The names the import's walk reads, read out of the Rust table that owns them.
 *
 * The walk in `veloq-import` decides what a file is, and its `READABLE` table lists every suffix
 * it reads with the MIME types and uniform type identifiers a platform gives a file of it. The app,
 * Connect and the native config read a generated copy of that table rather than a list of their
 * own, so a format the walk learns is offered everywhere at once.
 */

/** One row of the walk's table, as the generated copy holds it. */
export interface ReadableRow {
  /** The lowercase end of a file name, with its dot. */
  suffix: string;
  /** The `Format` variant the walk reads it as. */
  format: string;
  /** Whether the format holds other files rather than being a ride. */
  container: boolean;
  mimeTypes: string[];
  uttypes: string[];
}

const RIDE_FORMATS = new Set(['Fit', 'Gpx', 'Tcx']);

const strings = (list: string): string[] => [...list.matchAll(/"([^"]*)"/g)].map((m) => m[1] ?? '');

/** The rows of `READABLE` in `walk.rs`, in their order. */
export function readRustReadable(source: string): ReadableRow[] {
  const table = /pub const READABLE: &\[Readable\] = &\[([\s\S]*?)\n\];/.exec(source)?.[1];
  if (!table) throw new Error('READABLE is missing from walk.rs');
  const rows = [
    ...table.matchAll(
      /readable\(\s*"([^"]+)",\s*Format::(\w+),\s*(?:None|Some\("[^"]*"\)),\s*&\[([^\]]*)\],\s*&\[([^\]]*)\],?\s*\)/g
    ),
  ].map(([, suffix = '', format = '', mimes = '', uttypes = '']) => ({
    suffix,
    format,
    container: !RIDE_FORMATS.has(format),
    mimeTypes: strings(mimes),
    uttypes: strings(uttypes),
  }));
  const written = table.match(/readable\(/g)?.length ?? 0;
  if (rows.length === 0 || rows.length !== written) {
    throw new Error(`read ${rows.length} of the ${written} READABLE rows in walk.rs`);
  }
  return rows;
}

/** The generated file's text. */
export function renderReadable(rows: readonly ReadableRow[]): string {
  return `${JSON.stringify(rows, null, 2)}\n`;
}
