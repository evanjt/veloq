#!/usr/bin/env node
// Connect uses one word per idea. A section's count is traversals and a route's is activities,
// an activity is never a ride, and a count never says passes, attempts or visits. The glossary
// is in `web/connect/AGENTS.md`. This reads the English strings of the `connectPage` namespace
// and refuses a retired term. Other locales follow the English wording.
//
// Allowed: a sport's own name (`families.ride`, the threshold sport names) and a verb use of
// "passes" in the relay copy.
//
// Usage: node scripts/lint-connect-terms.mjs [--root DIR]

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { trackedText } from './lib/indexedSources.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const rootAt = args.indexOf('--root');
const root = rootAt === -1 ? resolve(HERE, '..') : resolve(args[rootAt + 1]);

const RETIRED = /\b(rides?|passes|pass|attempts?|visits?|visited|delta)\b/i;
const ALLOWED_KEYS = new Set(['families.ride', 'fitness.recentRides', 'connection.howRelay']);
const ALLOWED_PREFIXES = ['settings.thresholds.sports.'];

export function termFailures(node, prefix = '') {
  const found = [];
  for (const [key, value] of Object.entries(node)) {
    const path = prefix + key;
    if (value && typeof value === 'object') {
      found.push(...termFailures(value, `${path}.`));
      continue;
    }
    if (typeof value !== 'string') continue;
    if (ALLOWED_KEYS.has(path) || ALLOWED_PREFIXES.some((p) => path.startsWith(p))) continue;
    // A placeholder is a variable name, not words an athlete reads.
    const words = value.replace(/\{\{[^}]*\}\}/g, '');
    const hit = words.match(RETIRED);
    if (hit) found.push({ path, term: hit[0] });
  }
  return found;
}

// The strings as the tree records them, so a locale another session has open here is not judged.
const bundleText = trackedText(root, 'src/i18n/locales/en-GB.json');
if (bundleText === undefined) {
  console.error('src/i18n/locales/en-GB.json is not in the tree, so no term was checked.');
  process.exit(1);
}
const bundle = JSON.parse(bundleText);
const failures = termFailures(bundle.connectPage ?? {}).map(
  ({ path, term }) =>
    `connectPage.${path} says "${term}", a retired Connect term. Use the glossary word in web/connect/AGENTS.md.`
);
if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exit(1);
}
