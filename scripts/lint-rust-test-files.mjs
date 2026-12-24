#!/usr/bin/env node
// A Rust file under a `tests` directory has to hold a test, an item a test calls,
// or the module declarations of its suite. A file with none of those is a header
// with nothing under it: a reader who opens it takes the behaviour it names as
// covered, and it is not.
//
// Support modules pass because they define an item. An aggregator passes because
// its `mod` lines are judged through their own files. A comment alone, or a bare
// `use`, is refused.

import { treeSources } from './lib/indexedSources.mjs';
import { guardRoot } from './lib/guardArgs.mjs';

const ROOT = guardRoot(import.meta.url);
const TESTS_DIR = /(^|\/)tests\//;
const VENDORED = /(^|\/)vendor\//;
const TEST = /#\[(?:[\w:]+::)?(?:test|rstest|test_case)\b|\bproptest!/;
const ITEM =
  /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:(?:async|unsafe|extern "C")\s+)*(?:fn|struct|enum|trait|impl|const|static|type|union|macro_rules!)\b/m;
const MODULE = /^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+\w+\s*;/m;

// Block comments first, then line comments. A string holding `//` can hide the rest
// of its line, which only matters when that rest names an item, and no test file does.
const codeOnly = (source) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

const offenders = [];
for (const [file, bytes] of treeSources(ROOT, ['modules'])) {
  if (!file.endsWith('.rs') || !TESTS_DIR.test(file) || VENDORED.test(file)) continue;
  const code = codeOnly(bytes.toString('utf8'));
  if (!TEST.test(code) && !ITEM.test(code) && !MODULE.test(code)) offenders.push(file);
}

if (offenders.length > 0) {
  console.error('lint-rust-test-files: a Rust test file holds no test, item or module:');
  for (const file of offenders) console.error(`  ${file}`);
  console.error(
    'Add the test it was meant to hold, or delete the file and the `mod` line that names it.'
  );
  process.exit(1);
}
console.log('lint-rust-test-files: every Rust test file holds a test, an item or a module');
