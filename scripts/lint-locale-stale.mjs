#!/usr/bin/env node
// A locale string whose English changed in a change that left the locale alone is stale.
//
// Each locale is judged against the bundle it was translated from: en-GB, or the base a regional
// variant overrides. The change judged is the one being committed, the staged bundles against HEAD,
// so a commit that rewords English must bring its translations along in the same commit. A range
// that has already landed is judged with --from and --to. Each key listed names the English that
// changed and the locale that did not follow, and the guard fails until the list is empty.
//
// Usage: node scripts/lint-locale-stale.mjs [--from REV] [--to REV]
//   --from defaults to HEAD, --to to the index. A bundle missing at a revision is empty.

import { execFileSync } from 'node:child_process';
import { basename } from 'node:path';

import { flag, guardRoot } from './lib/guardArgs.mjs';
import { gitFreeEnv } from './lib/indexedSources.mjs';
import { flatten, LOCALES_DIR, REFERENCE, REGIONAL_PAIRS } from './lib/localeBundles.mjs';
import { staleLocaleKeys } from './lib/localeStale.mjs';

const root = guardRoot(import.meta.url);
const from = flag('--from') ?? 'HEAD';
const to = flag('--to');

const git = (args) =>
  execFileSync('git', args, {
    cwd: root,
    env: gitFreeEnv(),
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  }).toString('utf8');

/** The bundle file a locale is judged against: its regional base, else en-GB. */
const referenceOf = new Map(REGIONAL_PAIRS);

/** A revision's bundle text, the index's when `rev` is empty; undefined where it is missing. */
function textAt(rev, file) {
  try {
    return git(['show', `${rev ?? ''}:${file}`]);
  } catch {
    return undefined;
  }
}

/** The flattened bundle at a revision, empty when the file is not there. */
function bundleAt(rev, file) {
  const text = textAt(rev, file);
  return text === undefined ? new Map() : flatten(JSON.parse(text));
}

/** The locale bundles at the judged side of the change, by locale name. */
function locales() {
  const listing =
    to === undefined
      ? git(['ls-files', '--', `${LOCALES_DIR}/`])
      : git(['ls-tree', '-r', '--name-only', to, '--', `${LOCALES_DIR}/`]);
  return listing
    .split('\n')
    .filter((file) => file.endsWith('.json'))
    .map((file) => basename(file, '.json'))
    .filter((name) => name !== REFERENCE)
    .sort();
}

const failures = [];
for (const locale of locales()) {
  const reference = referenceOf.get(locale) ?? REFERENCE;
  const referenceFile = `${LOCALES_DIR}/${reference}.json`;
  const localeFile = `${LOCALES_DIR}/${locale}.json`;
  const before = {
    reference: bundleAt(from, referenceFile),
    locale: bundleAt(from, localeFile),
  };
  const after = {
    reference: bundleAt(to, referenceFile),
    locale: bundleAt(to, localeFile),
  };
  for (const key of staleLocaleKeys(before, after)) {
    failures.push(
      `${locale}: ${key} was translated from an earlier ${reference} text, which changed and ${locale} did not follow`
    );
  }
}

if (failures.length) {
  console.error(failures.join('\n'));
  console.error(
    `${failures.length} locale string(s) left behind by their English. Retranslate them.`
  );
  process.exit(1);
}
console.log('Every locale string follows the English it was changed from.');
