#!/usr/bin/env node
// Compare regenerated bindings with the index without rewriting the checkout.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { gitFreeEnv, indexedSources } from './lib/indexedSources.mjs';

const MODULE = 'modules/veloqrs';
// The status of a check that could not run. It refuses, and blames no rule and no build.
const NOT_JUDGED = 75;

class NotJudged extends Error {}

const DIRECTORIES = ['src/generated', 'cpp/generated'];

function generatedFiles(root, directory, files = new Map()) {
  for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) generatedFiles(root, path, files);
    else files.set(`${MODULE}/${path}`, readFileSync(join(root, path)));
  }
  return files;
}

function generate(root, output) {
  const run = spawnSync('npm', ['run', '--silent', 'ffi:generate', '--', '--out-dir', output], {
    cwd: root,
    env: gitFreeEnv(),
    stdio: 'inherit',
  });
  if (run.error) throw new NotJudged(`could not start binding generation: ${run.error.message}`);
  // 127 is a shell that found no command, as with a missing compiler. A signal is a generator ended
  // from outside, which says nothing about the bindings.
  if (run.status === 127 || run.signal) {
    throw new NotJudged(`binding generation could not run (${run.signal ?? `exit ${run.status}`})`);
  }
  if (run.status !== 0) {
    throw new Error(`binding generation failed (${run.signal ?? `exit ${run.status}`})`);
  }
}

function check(root) {
  const committed = indexedSources(
    root,
    DIRECTORIES.map((dir) => `${MODULE}/${dir}`)
  );
  if (committed.size === 0) throw new Error('read nothing from the indexed bindings');
  // Under the root, not the system temp directory: the root's ignore rule covers
  // this scratch name, so an interrupted run leaves nothing in git status.
  const output = mkdtempSync(join(root, '.bindings-fresh-'));
  try {
    generate(root, output);
    const generated = new Map(DIRECTORIES.flatMap((dir) => [...generatedFiles(output, dir)]));
    const paths = new Set([...committed.keys(), ...generated.keys()]);
    const changed = [...paths].filter((path) => {
      const before = committed.get(path);
      const after = generated.get(path);
      return !before || !after || !before.equals(after);
    });
    if (changed.length > 0) {
      throw new Error(
        `stale bindings:\n${changed.sort().join('\n')}\nRun npm run ffi:generate and stage the result.`
      );
    }
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
}

try {
  const at = process.argv.indexOf('--root');
  const root = at === -1 ? process.cwd() : resolve(process.argv[at + 1]);
  check(root);
  console.log('check-bindings-fresh: indexed bindings match the Rust source');
} catch (error) {
  const unrun = error instanceof NotJudged;
  console.error(`check-bindings-fresh: ${unrun ? 'not judged, ' : ''}${error.message}`);
  process.exitCode = unrun ? NOT_JUDGED : 1;
}
