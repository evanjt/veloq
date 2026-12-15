// The one judge of a baseline ratchet that has fallen below its record.
//
// A ratchet holds each file to the count its baseline records. Above the record fails. Below it,
// the tree has beaten the record and the baseline should be lowered, so that fails too and names
// the entries to lower with the `--write` command.
//
// A per-file count ratchet is the same judgement over a map of file to count. `fileCountRatchet`
// owns the baseline file, the `--write` rewrite, the over and under split and the exit code, so a
// lint only computes its counts.

import { readFileSync, writeFileSync } from 'node:fs';

import { baselineText } from './indexedSources.mjs';

/** The baseline is the count map itself. */
const FLAT_SHAPE = {
  read: (stored) => stored,
  write: (sorted) => sorted,
};

function storedOrNull(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Prints the entries that sit below their baseline and returns the exit code for the ratchet.
 * `over` is judged by the caller, which has already printed it.
 *
 * @param {{ over: unknown[], under: unknown[], line: (row: any) => string, writeCommand: string }} args
 */
export function settleRatchet({ over, under, line, writeCommand }) {
  if (under.length > 0) {
    console.error('\nThe tree has beaten its baseline. Lower it, so the ground stays taken:');
    for (const row of under) console.error(line(row));
    console.error(`\n  ${writeCommand}`);
  }
  return over.length === 0 && under.length === 0 ? 0 : 1;
}

/**
 * Judges a map of file to count against the baseline file beside it, and returns the exit code.
 * With `write`, rewrites the baseline from `counts` and returns 0.
 *
 * `header` lines print above the over list, and `detail(file)` is appended to each over row.
 * `shape` maps the stored file to its count map and writes the counts back, for a baseline that
 * keeps more than the counts.
 *
 * @param {{
 *   counts: Record<string, number>,
 *   baselineFile: string,
 *   label: string,
 *   header?: string[],
 *   writeCommand: string,
 *   write?: boolean,
 *   shape?: { read: (stored: any) => Record<string, number>, write: (sorted: Record<string, number>, stored: any) => unknown },
 *   detail?: (file: string) => string,
 * }} args
 */
export function fileCountRatchet({
  counts,
  baselineFile,
  label,
  header = [],
  writeCommand,
  write = process.argv.includes('--write'),
  shape = FLAT_SHAPE,
  detail = () => '',
}) {
  const sorted = Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
  const files = Object.keys(sorted).length;
  const total = Object.values(sorted).reduce((sum, n) => sum + n, 0);

  if (write) {
    writeFileSync(
      baselineFile,
      JSON.stringify(shape.write(sorted, storedOrNull(baselineFile)), null, 2) + '\n'
    );
    console.log(`${label} baseline written: ${total} across ${files} files`);
    return 0;
  }

  const baseline = shape.read(JSON.parse(baselineText(baselineFile)));
  const over = [];
  const under = [];
  for (const [file, n] of Object.entries(sorted)) {
    const allowed = baseline[file] ?? 0;
    if (n > allowed) over.push([file, n, allowed]);
    else if (n < allowed) under.push([file, n, allowed]);
  }
  for (const file of Object.keys(baseline)) {
    if (!(file in sorted)) under.push([file, 0, baseline[file]]);
  }

  if (over.length === 0 && under.length === 0) {
    console.log(`${label}: ${total} across ${files} files, all at baseline.`);
    return 0;
  }

  if (over.length > 0) {
    for (const line of header) console.error(line);
    for (const [file, n, allowed] of over) {
      console.error(`  ${file}  ${n}, baseline ${allowed}${detail(file)}`);
    }
  }
  return settleRatchet({
    over,
    under,
    line: ([file, n, allowed]) => `  ${file}  ${n}, baseline ${allowed}`,
    writeCommand,
  });
}
