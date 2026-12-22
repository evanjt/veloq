#!/usr/bin/env node
// Every file the Rust tree embeds must exist in the tree.
//
// The native builds hash the Rust inputs before Cargo runs, and the hasher
// reads each `include_str!`, `include_bytes!` and `include!` path in every
// `.rs` file under `modules/veloqrs/rust`, vendored crates included, whether
// or not a `#[cfg(test)]` module holds it. A vendored crate that ships without
// the fixture its tests embed therefore stops every Android and Apple build at
// once, before any compile says anything. The hasher owns the reading and this
// guard only asks it over the whole tree.
//
// Usage: node scripts/check-rust-embeds.mjs [--root DIR]

import { createRequire } from 'node:module';
import { join } from 'node:path';

import { guardRoot } from './lib/guardArgs.mjs';

const require = createRequire(import.meta.url);
const { rustInputFiles } = require('../modules/veloqrs/scripts/rust-inputs.js');

const root = guardRoot(import.meta.url);

try {
  rustInputFiles(join(root, 'modules/veloqrs/rust'));
} catch (error) {
  console.error(`check:rust-embeds: ${error.message}`);
  process.exit(1);
}
