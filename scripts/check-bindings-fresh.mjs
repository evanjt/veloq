#!/usr/bin/env node
// Compare regenerated bindings with the index without rewriting the checkout.

import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { gitFreeEnv, indexedSources } from './lib/indexedSources.mjs';

const MODULE = 'modules/veloqrs';
// The status of a check that could not run. It refuses, and blames no rule and no build.
const NOT_JUDGED = 75;

class NotJudged extends Error {}

const DIRECTORIES = ['src/generated', 'cpp/generated'];

// The scratch directory the generator writes into, and the generator while it runs.
let scratch = '';
let generator = null;

function removeScratch() {
  if (scratch) rmSync(scratch, { recursive: true, force: true });
  scratch = '';
}

function generatedFiles(root, directory, files = new Map()) {
  for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) generatedFiles(root, path, files);
    else files.set(`${MODULE}/${path}`, readFileSync(join(root, path)));
  }
  return files;
}

// Asynchronous, so a signal is handled while the generator runs. The generator has its own
// process group, so stopping it takes everything it started.
function generate(root, output) {
  return new Promise((done, fail) => {
    const run = spawn('npm', ['run', '--silent', 'ffi:generate', '--', '--out-dir', output], {
      cwd: root,
      env: gitFreeEnv(),
      stdio: 'inherit',
      detached: true,
    });
    generator = run;
    run.on('error', (error) =>
      fail(new NotJudged(`could not start binding generation: ${error.message}`))
    );
    run.on('close', (status, signal) => {
      generator = null;
      // 127 is a shell that found no command, as with a missing compiler. A signal is a generator
      // ended from outside, which says nothing about the bindings.
      if (status === 127 || signal) {
        fail(new NotJudged(`binding generation could not run (${signal ?? `exit ${status}`})`));
      } else if (status !== 0) {
        fail(new Error(`binding generation failed (exit ${status})`));
      } else {
        done();
      }
    });
  });
}

async function check(root) {
  const committed = indexedSources(
    root,
    DIRECTORIES.map((dir) => `${MODULE}/${dir}`)
  );
  if (committed.size === 0) throw new Error('read nothing from the indexed bindings');
  // Under the root, not the system temp directory: the root's ignore rule covers
  // this scratch name, so an interrupted run leaves nothing in git status.
  scratch = mkdtempSync(join(root, '.bindings-fresh-'));
  const output = scratch;
  try {
    await generate(root, output);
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
    removeScratch();
  }
}

// A signal stops the generator's whole group, then the scratch directory is removed, and only
// then does the process exit with the status a signal gives. A SIGKILL cannot be caught, so a run
// killed outright still leaves its scratch directory; the lint config ignores it, and no type-check
// include reaches the root.
for (const [signal, status] of [
  ['SIGINT', 130],
  ['SIGHUP', 129],
  ['SIGTERM', 143],
]) {
  process.once(signal, () => {
    const run = generator;
    const exit = () => {
      removeScratch();
      process.exit(status);
    };
    if (!run) return exit();
    run.once('close', exit);
    try {
      process.kill(-run.pid, 'SIGKILL');
    } catch {
      exit();
    }
  });
}

try {
  const at = process.argv.indexOf('--root');
  const root = at === -1 ? process.cwd() : resolve(process.argv[at + 1]);
  await check(root);
  console.log('check-bindings-fresh: indexed bindings match the Rust source');
} catch (error) {
  const unrun = error instanceof NotJudged;
  console.error(`check-bindings-fresh: ${unrun ? 'not judged, ' : ''}${error.message}`);
  process.exitCode = unrun ? NOT_JUDGED : 1;
}
