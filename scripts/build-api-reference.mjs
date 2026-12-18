#!/usr/bin/env node
// Writes site/static/api/index.html, the link's API reference, from web/connect/schema.json, and the
// getting-started page, the panel's data and the link README's examples from the example files.
//
// Usage: node scripts/build-api-reference.mjs [--check]
//   --check  exit 1 when a written file is not the render of its sources, both as the tree records them

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { renderApiReference } from './lib/apiReference.mjs';
import { renderGettingStarted } from './lib/gettingStarted.mjs';
import { trackedText } from './lib/indexedSources.mjs';
import {
  EXAMPLES_JSON,
  PUBLISHED_JSON,
  README,
  examplesJson,
  loadExamples,
  publishedJson,
  renderReadme,
} from './lib/linkExamples.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PAGE = 'site/static/api/index.html';
const START = 'site/static/api/start/index.html';
const SCHEMA = 'web/connect/schema.json';

// The check reads the index, so an unsaved edit in this checkout is not what a landing is judged
// on. The write path keeps the disk: it renders the schema the developer has just edited into the
// page the checkout shows.
if (process.argv.includes('--check')) {
  const schemaText = trackedText(ROOT, SCHEMA);
  if (schemaText === undefined) {
    console.error(`${SCHEMA} is not in the tree`);
    process.exit(1);
  }
  const html = renderApiReference(JSON.parse(schemaText));
  // a missing page is out of date
  const kept = trackedText(ROOT, PAGE) ?? '';
  if (kept !== html) {
    console.error(
      'site/static/api/index.html is out of date; run: node scripts/build-api-reference.mjs'
    );
    process.exit(1);
  }
  const examples = loadExamples((path) => trackedText(ROOT, path));
  const readme = trackedText(ROOT, README) ?? '';
  const rendered = [
    [START, renderGettingStarted(examples, JSON.parse(schemaText))],
    [EXAMPLES_JSON, examplesJson(examples)],
    [PUBLISHED_JSON, publishedJson(examples)],
    [README, renderReadme(readme, examples)],
  ];
  for (const [path, text] of rendered) {
    if ((trackedText(ROOT, path) ?? '') !== text) {
      console.error(`${path} is out of date; run: node scripts/build-api-reference.mjs`);
      process.exit(1);
    }
  }
} else {
  const schema = JSON.parse(readFileSync(join(ROOT, SCHEMA), 'utf8'));
  const html = renderApiReference(schema);
  mkdirSync(dirname(join(ROOT, PAGE)), { recursive: true });
  writeFileSync(join(ROOT, PAGE), html);
  const read = (path) => readFileSync(join(ROOT, path), 'utf8');
  const examples = loadExamples(read);
  writeFileSync(join(ROOT, EXAMPLES_JSON), examplesJson(examples));
  writeFileSync(join(ROOT, PUBLISHED_JSON), publishedJson(examples));
  writeFileSync(join(ROOT, README), renderReadme(read(README), examples));
  mkdirSync(dirname(join(ROOT, START)), { recursive: true });
  writeFileSync(join(ROOT, START), renderGettingStarted(examples, schema));
}
