// The one judge of a baseline ratchet that has fallen below its record.
//
// A ratchet holds each file to the count its baseline records. Above the record fails. Below it,
// the tree has beaten the record and the baseline should be lowered, so that fails too and names
// the entries to lower with the `--write` command.
//
// In a landing or a job's own check a beaten count passes, because the lander lowers the baseline
// over the batch (`--lower`). The commit hook and the daily run stay strict.
//
// A per-file count ratchet is the same judgement over a map of file to count. `fileCountRatchet`
// owns the baseline file, the `--write` rewrite, the over and under split and the exit code, so a
// lint only computes its counts.

import { readFileSync, writeFileSync } from 'node:fs';

import { baselineText } from './indexedSources.mjs';

/**
 * True when the run is a landing or a job's check, where a beaten baseline is lowered by the
 * lander and so is not a failure. The commit hook and the daily run set none of these.
 *
 * @param {Record<string, string | undefined>} [env]
 */
export function landingMode(env = process.env) {
  return Boolean(env.VELOQ_JOB_GATE || env.VELOQ_LAND_BASE || env.VELOQ_MERGE_BASE);
}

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
 * The baseline with every beaten count written down and every row the tree no longer holds
 * dropped. A count above its row is kept at the row, so lowering never hides a fault from the
 * judge that runs after it.
 *
 * @param {Record<string, number>} baseline
 * @param {Record<string, number>} counts
 */
export function lowerCountMap(baseline, counts) {
  const lowered = {};
  for (const [file, allowed] of Object.entries(baseline)) {
    const n = counts[file] ?? 0;
    if (n > 0) lowered[file] = Math.min(n, allowed);
  }
  return lowered;
}

/**
 * Lowers a flat count baseline file in place and names it on stdout for the lander when it changed.
 * Returns 0 either way.
 *
 * @param {{ baselineFile: string, counts: Record<string, number>, label: string }} args
 */
export function lowerFlatBaseline({ baselineFile, counts, label }) {
  const baseline = JSON.parse(baselineText(baselineFile));
  const lowered = lowerCountMap(baseline, counts);
  if (JSON.stringify(lowered) === JSON.stringify(baseline)) return 0;
  writeFileSync(baselineFile, JSON.stringify(lowered, null, 2) + '\n');
  console.log(`${baselineFile}\t${label}`);
  return 0;
}

/**
 * Prints the entries that sit below their baseline and returns the exit code for the ratchet.
 * `over` is judged by the caller, which has already printed it.
 *
 * @param {{ over: unknown[], under: unknown[], line: (row: any) => string, writeCommand: string, landing?: boolean }} args
 */
export function settleRatchet({ over, under, line, writeCommand, landing = landingMode() }) {
  if (under.length > 0 && landing) {
    console.log(`${under.length} baseline entries beaten, to be lowered at landing.`);
    return over.length === 0 ? 0 : 1;
  }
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
 * With `lower`, a count the tree has beaten is written down and a row the tree no longer holds is
 * dropped. A count above its baseline is left for the judge, so lowering never hides a fault. Each
 * baseline written prints `<baseline file>\t<label>` for the lander to stage.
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
 *   lower?: boolean,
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
  lower = process.argv.includes('--lower'),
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
  if (lower) {
    const lowered = lowerCountMap(baseline, sorted);
    if (JSON.stringify(lowered) === JSON.stringify(baseline)) return 0;
    writeFileSync(
      baselineFile,
      JSON.stringify(shape.write(lowered, storedOrNull(baselineFile)), null, 2) + '\n'
    );
    console.log(`${baselineFile}\t${label}`);
    return 0;
  }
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
