#!/usr/bin/env node
// English copy says activity, never ride, outside sport names. A library holds
// runs, swims and walks as well as rides, and a count that read "12 rides" over
// a run was wrong. Sport names ("Gravel Ride") and the verb ("roads you ride")
// are correct and pass.
//
// Checked: the English locale bundles, the docs pages and the store release
// notes. A locale value is a failure on any "ride" or "rides" unless the whole
// value is a sport name. Prose in a docs page or a release note is a failure on
// "rides", or on "ride" after a determiner, outside code spans.

import { indexedSources, refuseEmptyListing } from './lib/indexedSources.mjs';
import { guardRoot } from './lib/guardArgs.mjs';
import { flatten } from './lib/localeBundles.mjs';

const ENGLISH_LOCALES = /^src\/i18n\/locales\/en(-[A-Za-z]+)?\.json$/;
const DOCS = /^site\/src\/content\/docs\/.+\.mdx?$/;
const RELEASE_NOTES =
  /^config\/fastlane\/metadata\/(ios\/en-[A-Za-z]+\/release_notes\.txt|android\/en-[A-Za-z]+\/changelogs\/[^/]+\.txt)$/;

const SPORT_NAME =
  /^(E-)?(Mountain Bike |E-Mountain Bike |Gravel |Track |Virtual |Bike |E-Bike )?Ride$/;
const ANY_RIDE = /\brides?\b/i;
const PROSE_RIDE =
  /\brides\b|(^|[.!?]\s+)ride\b|\b(a|an|the|this|that|each|every|one|your|my|its|their|per|new|whole|last|first|next|same|other|any|no|another|recorded|imported|oldest|stored|own|shortest)\s+ride\b/i;

const root = guardRoot(import.meta.url);

const tracked = indexedSources(root, [
  'src/i18n/locales',
  'site/src/content/docs',
  'config/fastlane/metadata',
]);
refuseEmptyListing(tracked, 'Generic ride guard');

const failures = [];

for (const [file, bytes] of tracked) {
  const text = bytes.toString('utf8');
  if (ENGLISH_LOCALES.test(file)) {
    for (const [path, value] of flatten(JSON.parse(text))) {
      if (typeof value !== 'string' || SPORT_NAME.test(value.trim())) continue;
      if (ANY_RIDE.test(value)) failures.push(`${file}  ${path}: ${value}`);
    }
  } else if (DOCS.test(file) || RELEASE_NOTES.test(file)) {
    text.split('\n').forEach((line, index) => {
      const prose = line.replace(/`[^`]*`/g, '');
      if (PROSE_RIDE.test(prose)) failures.push(`${file}:${index + 1}  ${line.trim()}`);
    });
  }
}

if (failures.length > 0) {
  console.error(
    `English copy says activity, never ride, outside sport names. ${failures.length} places:\n`
  );
  for (const f of failures) console.error(`  ${f}`);
  process.exit(1);
}

console.log('Generic ride guard: English copy says activity outside sport names.');
