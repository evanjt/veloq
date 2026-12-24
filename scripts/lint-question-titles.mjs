#!/usr/bin/env node
// A settings group header or an info title reads as a label, so it is a noun
// phrase: "Appearance", "Card ranking". A short English string that opens with
// a question word ("What it shows me", "Why this card was chosen") is a clause
// where a noun belongs. This fails on any such string in an English locale,
// whatever its key, so a title added later is held to the same shape.
//
// A sentence or a question is not a label and passes: the string must be at
// most six words and end without punctuation. A title is capitalised, so a
// string opening in lower case ("how you felt", "when Veloq opens") is a clause
// inside a sentence and is not read as a heading.
//
// `--root` points the lint at another tree, so the rule itself can be tested.

import { refuseEmptyListing, treeSources } from './lib/indexedSources.mjs';
import { guardRoot } from './lib/guardArgs.mjs';
import { flatten } from './lib/localeBundles.mjs';

const ROOT = guardRoot(import.meta.url);

const LOCALES = /^src\/i18n\/locales\/en(-[A-Za-z]+)?\.json$/;
const QUESTION_WORD = /^(What|How|Why|Where|Which|Who|When)\b/;
const MAX_WORDS = 6;

const failures = [];

const sources = treeSources(ROOT, ['src/i18n/locales']);
refuseEmptyListing(sources, 'Question-title guard');

for (const [file, bytes] of sources) {
  if (!LOCALES.test(file)) continue;
  for (const [path, value] of flatten(JSON.parse(bytes.toString('utf8')))) {
    if (typeof value !== 'string') continue;
    const text = value.trim();
    if (
      QUESTION_WORD.test(text) &&
      text.split(/\s+/).length <= MAX_WORDS &&
      !/[.?!:]$/.test(text)
    ) {
      failures.push(`${file}  ${path} = "${value}"`);
    }
  }
}

if (failures.length > 0) {
  console.error('A title, header or group label opens with a question word. Use a noun.\n');
  for (const f of failures) console.error(`  ${f}`);
  process.exit(1);
}

console.log('Question-title guard: no label opens with a question word.');
