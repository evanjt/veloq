#!/usr/bin/env npx tsx
/**
 * Refuse a commit carrying unformatted Rust.
 *
 * Runs only when the staged set contains a `.rs` file this repository owns, so
 * a TypeScript-only commit pays nothing. See lib/rustFmtGate.ts for why this
 * is rustfmt per file rather than `cargo fmt` over the crate.
 */

import { execFileSync, spawnSync } from 'child_process';
import { relative, resolve } from 'path';

import { EDITION, parseStagedList, stagedRustFiles } from './lib/rustFmtGate';

/**
 * `--write FILE...` formats the Rust among the given paths in place instead of
 * checking the staged set, for the landing's format commit.
 */
const writeIndex = process.argv.indexOf('--write');
const writing = writeIndex !== -1;

function staged(): string[] {
  const raw = execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'], {
    encoding: 'utf-8',
  });
  return stagedRustFiles(parseStagedList(raw));
}

const files = writing ? stagedRustFiles(process.argv.slice(writeIndex + 1)) : staged();
if (files.length === 0) {
  process.exit(0);
}

// From the Rust workspace, where `cargo fmt` in the merge gates and CI runs, so
// the staged check and the whole-crate check read the same directory.
const rustDir = resolve('modules/veloqrs/rust');
const result = spawnSync(
  'rustfmt',
  [
    `--edition=${EDITION}`,
    ...(writing ? [] : ['--check']),
    ...files.map((file) => relative(rustDir, resolve(file))),
  ],
  { cwd: rustDir, encoding: 'utf-8' }
);

if (result.error) {
  console.error('rustfmt is not on PATH and Rust files need it.');
  console.error('Install it with `rustup component add rustfmt`, or unstage the Rust changes.');
  process.exit(1);
}

if (writing) {
  process.exit(result.status ?? 1);
}

if (result.status === 0) {
  process.exit(0);
}

console.error(`Refusing to commit: ${files.length} staged Rust file(s) are not rustfmt clean.`);
console.error('');
console.error(result.stdout?.trim() ?? '');
console.error(result.stderr?.trim() ?? '');
console.error('');
console.error('Run `cd modules/veloqrs/rust && cargo fmt`, then stage the result.');
process.exit(1);
