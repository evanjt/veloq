#!/usr/bin/env node
// Linux gives a new thread its creator's `comm`, so a bare `thread::spawn` for a
// long pass reads as the JavaScript thread in a per-thread sampler, and the pass
// cannot be told from the thread that started it.
//
// Spawn through `crate::threads::spawn_named` with a name of fifteen bytes
// or fewer: the kernel keeps fifteen, a debug build panics on a longer one and a release
// build truncates it, where it can collide with another thread's name. Test code is exempt: a `#[cfg(test)]` item, a `tests` directory and
// a `tests.rs` file.

import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { treeSources } from './lib/indexedSources.mjs';
import { guardRoot } from './lib/guardArgs.mjs';

const ROOT = guardRoot(import.meta.url);
const CRATE = join(ROOT, 'modules/veloqrs/rust/veloqrs');
const SPAWN = /\bthread::spawn\s*\(/;

const isTestFile = (rel) => /(^|\/)tests(\/|\.rs$)/.test(rel);

// Lines of `source` that sit inside a `#[cfg(test)]` item, found by counting
// braces from the item the attribute precedes.
const testLines = (lines) => {
  const inTest = new Set();
  let pending = false;
  let depth = 0;
  let open = false;
  for (let i = 0; i < lines.length; i++) {
    const code = lines[i].replace(/\/\/.*$/, '');
    if (!open && /#\[cfg\(test\)\]/.test(code)) {
      pending = true;
      continue;
    }
    if (pending || open) {
      inTest.add(i);
      for (const ch of code) {
        if (ch === '{') {
          depth++;
          open = true;
          pending = false;
        } else if (ch === '}') depth--;
      }
      if (pending && code.includes(';')) pending = false;
      if (open && depth <= 0) {
        open = false;
        depth = 0;
      }
    }
  }
  return inTest;
};

export const bareSpawns = (rel, source) => {
  if (isTestFile(rel)) return [];
  const lines = source.split('\n');
  const inTest = testLines(lines);
  const found = [];
  lines.forEach((text, i) => {
    if (inTest.has(i)) return;
    if (/^\s*\/\//.test(text)) return;
    if (SPAWN.test(text.replace(/\/\/.*$/, ''))) found.push(i + 1);
  });
  return found;
};

const MAX_NAME_BYTES = 15;
const NAMED_SPAWN = /\b(?:try_)?spawn_(?:named|background)\s*\(\s*"([^"]*)"/g;

// Lines of the literal names longer than the kernel keeps, outside test code.
export const longNames = (rel, source) => {
  if (isTestFile(rel)) return [];
  const lines = source.split('\n');
  const inTest = testLines(lines);
  const found = [];
  for (const match of source.matchAll(NAMED_SPAWN)) {
    if (Buffer.byteLength(match[1]) <= MAX_NAME_BYTES) continue;
    const nameAt = match.index + match[0].lastIndexOf('"', match[0].length - 2);
    const line = source.slice(0, nameAt).split('\n').length;
    if (inTest.has(line - 1)) continue;
    found.push({ line, name: match[1] });
  }
  return found;
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const hits = [];
  for (const [rel, bytes] of treeSources(ROOT, [relative(ROOT, join(CRATE, 'src'))])) {
    if (!rel.endsWith('.rs')) continue;
    for (const line of bareSpawns(rel, bytes.toString('utf8'))) hits.push(`${rel}:${line}`);
  }
  const long = [];
  for (const [rel, bytes] of treeSources(ROOT, [relative(ROOT, join(CRATE, 'src'))])) {
    if (!rel.endsWith('.rs')) continue;
    // A change carried into a tree unstaged is judged on the file it wrote: a name long in the
    // index but already shortened on disk is the change being fixed, not a violation.
    let onDisk = null;
    try {
      onDisk = readFileSync(join(ROOT, rel), 'utf8');
    } catch {
      onDisk = null;
    }
    const stillLong = onDisk === null ? null : new Set(longNames(rel, onDisk).map((n) => n.name));
    for (const { line, name } of longNames(rel, bytes.toString('utf8'))) {
      if (stillLong !== null && !stillLong.has(name)) continue;
      long.push(`${rel}:${line} ${name} is ${Buffer.byteLength(name)} bytes`);
    }
  }
  if (long.length > 0) {
    console.error(
      `A thread name over ${MAX_NAME_BYTES} bytes panics in a debug build and is truncated in a release build:\n`
    );
    for (const hit of long) console.error(`  ${hit}`);
  }
  if (hits.length === 0) {
    if (long.length > 0) process.exit(1);
    console.log('Thread spawn guard: every engine thread is named within 15 bytes.');
    process.exit(0);
  }
  console.error('A bare thread::spawn reads as the JavaScript thread in a per-thread sampler.');
  console.error('Use crate::threads::spawn_named with a name of 15 characters or fewer:\n');
  for (const hit of hits) console.error(`  ${hit}`);
  process.exit(1);
}
