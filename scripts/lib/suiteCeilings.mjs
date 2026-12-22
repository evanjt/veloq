// The one judge of config/suite-ceilings.json.
//
// A ceiling holds a count where the last cut left it. Above it fails. Below it the tree has beaten
// the record, so a single commit fails too and names the number to lower it to; otherwise a cut is
// silently given back by the next change. A key that is missing or is not an integer is refused,
// since a missing ceiling read as zero or as unlimited judges nothing.
//
// The landing gate sets VELOQ_CEILINGS=lower. Then a count under its ceiling passes and its
// ceiling is lowered in the file, which the gate commits over the batch. Two builds that each moved
// a count set the ceiling from their own base, so the merged count can land under the merged
// ceiling, and a batch must not fail for that. Over the ceiling still fails in both modes.
//
// A guard computes its counts and hands them here, with the lines it wants printed under a count
// that is over its ceiling.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { trackedText } from './indexedSources.mjs';

export const CEILINGS = 'config/suite-ceilings.json';

/** Whether this run is a landing, which lowers a ceiling that sits above its count. */
export function landingMode(env = process.env) {
  return env.VELOQ_CEILINGS === 'lower';
}

/**
 * The parsed ceilings file, or `undefined` when it is missing or is not a JSON object. A landing
 * reads the working file, which the gate lowers before the batch is committed; a single commit
 * reads the index, which is what the commit would keep.
 */
export function readCeilings(root, { lower = landingMode() } = {}) {
  try {
    const text = lower
      ? readFileSync(join(root, CEILINGS), 'utf8')
      : (trackedText(root, CEILINGS) ?? '');
    const parsed = JSON.parse(text);
    return parsed !== null && typeof parsed === 'object' ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Judges `counts` against `ceilings`. Returns the failure lines, and `lowered`, the ceilings a
 * landing writes: each count under its ceiling, when `lower` is set. A count under its ceiling
 * fails when `lower` is not set, and the failure names the number to lower to.
 *
 * `detail` maps a key to the lines printed under that key when it is over. `absent`, when a
 * number, is the ceiling of a key the ceilings do not hold, for a table where a missing entry
 * means none is allowed; without it a missing key fails as having no integer.
 *
 * @param {Record<string, unknown> | undefined} ceilings
 * @param {Record<string, number>} counts
 * @param {Record<string, string[]>} [detail]
 * @param {{ lower?: boolean, absent?: number }} [options]
 * @returns {{ failures: string[], lowered: Record<string, number> }}
 */
export function judgeCeilings(ceilings, counts, detail = {}, { lower = false, absent } = {}) {
  if (ceilings === undefined) {
    return {
      failures: [`${CEILINGS} is missing or is not JSON, so the counts have no ceiling.`],
      lowered: {},
    };
  }
  const failures = [];
  const lowered = {};
  for (const [key, count] of Object.entries(counts)) {
    const ceiling = ceilings[key] ?? absent;
    if (!Number.isInteger(ceiling)) {
      failures.push(`${CEILINGS} has no integer for ${key}.`);
    } else if (count > ceiling) {
      failures.push(`${key} is ${count}, over its ceiling of ${ceiling}.`);
      failures.push(...(detail[key] ?? []).map((line) => `  ${line}`));
    } else if (count < ceiling) {
      if (lower) {
        lowered[key] = count;
      } else {
        failures.push(
          `${key} is ${count}, under its ceiling of ${ceiling}. Lower the ceiling to ${count}.`
        );
      }
    }
  }
  return { failures, lowered };
}

/** Writes `lowered` into the ceilings file under `root`, keeping every other key and its order. */
export function lowerCeilings(root, lowered) {
  const path = join(root, CEILINGS);
  const ceilings = JSON.parse(readFileSync(path, 'utf8'));
  mkdirSync(join(root, 'config'), { recursive: true });
  writeFileSync(path, JSON.stringify({ ...ceilings, ...lowered }, null, 2) + '\n');
}

/**
 * Judges `counts` against the tree's ceilings and returns the failure lines, empty when every
 * count sits exactly on its ceiling or, in landing mode, under it. A landing whose counts all
 * pass writes the lowered ceilings to the file, and writes nothing when any count fails.
 *
 * `lower` overrides the landing mode for a guard that must hold its ceiling in both, and `absent`
 * is the ceiling of a key the file does not hold (see `judgeCeilings`).
 *
 * @param {string} root
 * @param {Record<string, number>} counts
 * @param {Record<string, string[]>} [detail]
 * @param {{ lower?: boolean, absent?: number }} [options]
 * @returns {string[]}
 */
export function holdCeilings(root, counts, detail = {}, { lower = landingMode(), absent } = {}) {
  const { failures, lowered } = judgeCeilings(readCeilings(root, { lower }), counts, detail, {
    lower,
    absent,
  });
  if (failures.length === 0 && Object.keys(lowered).length > 0) lowerCeilings(root, lowered);
  return failures;
}
