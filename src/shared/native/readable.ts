/**
 * The names the import reads, generated from the walk's own table in `veloq-import`, so the
 * picker, the opened-file path and Connect offer what the walk reads and nothing else. Regenerate
 * with `npm run config:readable`; a guard fails a tree where the copy and the walk disagree.
 */

import rows from './readable.generated.json';

/** One name the walk reads, with the types a platform gives a file of it. */
export interface ReadableRow {
  /** The lowercase end of a file name, with its dot. */
  suffix: string;
  /** What the walk reads it as. */
  format: string;
  /** Whether it holds other files rather than being a ride. */
  container: boolean;
  mimeTypes: string[];
  uttypes: string[];
}

export const READABLE: readonly ReadableRow[] = rows;

/**
 * The types the import picker offers: every file. An export's index files and a strength
 * document are picked beside the rides, and no list of platform types covers a file whose
 * provider names it `application/octet-stream`, so the walk, not the picker, decides.
 */
export const IMPORT_PICK_TYPES: readonly string[] = ['*/*'];

/** The row a name ends with, the longest when two do, or null when the walk reads no such name. */
export function readableRow(name: string): ReadableRow | null {
  const lower = name.toLowerCase();
  let found: ReadableRow | null = null;
  for (const row of READABLE) {
    if (lower.endsWith(row.suffix) && row.suffix.length > (found?.suffix.length ?? 0)) found = row;
  }
  return found;
}
