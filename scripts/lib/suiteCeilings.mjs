// The one judge of config/suite-ceilings.json.
//
// A ceiling holds a count where the last cut left it. Above it fails. Below it the tree has beaten
// the record, so that fails too and names the number to lower it to; otherwise a cut is silently
// given back by the next change. A key that is missing or is not an integer is refused, since a
// missing ceiling read as zero or as unlimited judges nothing.
//
// A guard computes its counts and hands them here, with the lines it wants printed under a count
// that is over its ceiling.

import { trackedText } from './indexedSources.mjs';

export const CEILINGS = 'config/suite-ceilings.json';

/**
 * The parsed ceilings file as the tree records it, or `undefined` when it is missing or is not a
 * JSON object.
 */
export function readCeilings(root) {
  try {
    const parsed = JSON.parse(trackedText(root, CEILINGS) ?? '');
    return parsed !== null && typeof parsed === 'object' ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The failure lines for each count against its ceiling. `detail` maps a key to the lines printed
 * under that key when it is over.
 *
 * @param {Record<string, unknown> | undefined} ceilings
 * @param {Record<string, number>} counts
 * @param {Record<string, string[]>} [detail]
 * @returns {string[]}
 */
export function ceilingFailures(ceilings, counts, detail = {}) {
  if (ceilings === undefined) {
    return [`${CEILINGS} is missing or is not JSON, so the counts have no ceiling.`];
  }
  const failures = [];
  for (const [key, count] of Object.entries(counts)) {
    const ceiling = ceilings[key];
    if (!Number.isInteger(ceiling)) {
      failures.push(`${CEILINGS} has no integer for ${key}.`);
    } else if (count > ceiling) {
      failures.push(`${key} is ${count}, over its ceiling of ${ceiling}.`);
      failures.push(...(detail[key] ?? []).map((line) => `  ${line}`));
    } else if (count < ceiling) {
      failures.push(
        `${key} is ${count}, under its ceiling of ${ceiling}. Lower the ceiling to ${count}.`
      );
    }
  }
  return failures;
}

/**
 * Judges `counts` against the tree's ceilings and returns the failure lines, empty when every
 * count sits exactly on its ceiling.
 */
export function holdCeilings(root, counts, detail = {}) {
  return ceilingFailures(readCeilings(root), counts, detail);
}
