#!/usr/bin/env node
// Bring a worktree's `node_modules` back level with the main checkout's.
//
// A worktree holds a real `node_modules` directory of its own, one symlink per
// entry into the main checkout's, so `veloqrs` can point at the worktree's own
// module without repointing the one link the whole machine shares. Nothing
// refreshed that set: a package installed in the main checkout after the
// worktree was made is simply absent there, and the failure names the importer
// rather than the missing link. `@ubjs/core` arrived that way and seven suites
// read as the branch having broken the generated bindings.
//
// So this is re-runnable and runs before the gates: it adds what is missing and
// touches nothing else. `veloqrs` is never relinked, because which tree it
// should point at is the caller's business and `scripts/lint-module-link.mjs`
// is what holds that.
//
// In the main checkout, where `node_modules` is the real install, and in a
// worktree installed for native builds, there is nothing to do and it says so.

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';

// `cwd` does not decide which repository git reads: a hook exports GIT_DIR and
// GIT_COMMON_DIR and those win, which would point a run in a fixture at this
// repository's own main checkout.
const GIT_ENV = (() => {
  const env = { ...process.env };
  for (const key of [
    'GIT_DIR',
    'GIT_INDEX_FILE',
    'GIT_WORK_TREE',
    'GIT_OBJECT_DIRECTORY',
    'GIT_COMMON_DIR',
    'GIT_ALTERNATE_OBJECT_DIRECTORIES',
    'GIT_PREFIX',
    'GIT_CEILING_DIRECTORIES',
  ]) {
    delete env[key];
  }
  return env;
})();

const argv = process.argv.slice(2);
const root = resolve(flag('--root') ?? process.cwd());
const main = flag('--main') ? resolve(flag('--main')) : mainCheckout(root);

/** The module that belongs to the tree it is in, and is nobody else's to move. */
const OWN = 'veloqrs';

if (!main || realpathSafe(main) === realpathSafe(root)) {
  applyInstallPatches();
  console.log('Worktree modules: this is the main checkout, nothing to link.');
  process.exit(0);
}

const here = join(root, 'node_modules');
const there = join(main, 'node_modules');

if (!lstatSafe(here)?.isDirectory() || lstatSafe(here)?.isSymbolicLink()) {
  // A whole-directory symlink is the other worktree form, and it is level with
  // the main checkout by construction. An absent one is an install that has not
  // been run, which fails loudly on its own.
  console.log('Worktree modules: no per-entry set here, nothing to link.');
  process.exit(0);
}

// npm writes `.package-lock.json` into an installation it made, and the
// per-entry set links it like every other entry. A real one is a worktree
// installed by `npm run setup:native` for native builds, and linking the main
// checkout's packages into it would put another checkout's native outputs back
// under its build.
if (lstatSafe(join(here, '.package-lock.json'))?.isFile()) {
  // Linking the main checkout's copy of a package into this install would mix two
  // trees' dependency graphs, so a package it lacks is reported here instead. The
  // job provision step reinstalls such a tree from its lockfile.
  const missing = declaredMissing(here);
  if (missing.length > 0) {
    console.error(
      `Worktree modules: the installation of its own here lacks ${missing.join(', ')}, ` +
        `which package.json declares. Run npm ci in ${root}, then provision it again.`
    );
    process.exit(1);
  }
  applyInstallPatches();
  console.log('Worktree modules: an installation of its own here, nothing to link.');
  process.exit(0);
}

if (!lstatSafe(there)?.isDirectory()) {
  console.log(`Worktree modules: ${there} is not a directory, nothing to link.`);
  process.exit(0);
}

const linked = [];
for (const entry of readdirSync(there)) {
  if (entry === OWN) continue;
  // npm's record of what it installed: linked, an install here would write the
  // main checkout's copy.
  if (entry === '.package-lock.json') continue;
  const source = join(there, entry);
  const target = join(here, entry);
  if (isContainer(entry) && lstatSafe(source)?.isDirectory()) {
    // A scope or `.bin` is where npm moves packages and command links in and
    // out, so linked whole it would do that inside the main checkout's install.
    // Here it is a directory of its own holding one link per entry.
    if (lstatSafe(target)?.isSymbolicLink()) rmSync(target);
    mkdirSync(target, { recursive: true });
    for (const child of readdirSync(source)) {
      const childTarget = join(target, child);
      if (lstatSafe(childTarget)) continue;
      const childSource = join(source, child);
      symlinkSync(entry === '.bin' ? readlinkSync(childSource) : childSource, childTarget);
      linked.push(`${entry}/${child}`);
    }
    continue;
  }
  if (lstatSafe(target)) continue;
  symlinkSync(source, target);
  linked.push(entry);
}

console.log(
  linked.length === 0
    ? 'Worktree modules: level with the main checkout.'
    : `Worktree modules: linked ${linked.length} missing (${linked.join(', ')}).`
);

// These native dependencies must be copied before they are patched.
applyInstallPatches();

/**
 * The install-time patches the gates check: the expo-location altitude fix, the router's
 * route match, without which a second detail screen of one kind opens inside the first, and the
 * nitro JSI install selector, without which iOS aborts at launch. Each copies a linked package
 * into this tree before writing, so the main checkout's copy is never written from here.
 */
function applyInstallPatches() {
  execFileSync(process.execPath, [new URL('./patch-expo-location.js', import.meta.url).pathname], {
    cwd: root,
  });
  if (lstatSafe(join(root, 'node_modules', 'expo-router'))) {
    execFileSync(
      process.execPath,
      [new URL('./patch-expo-router-route-match.js', import.meta.url).pathname],
      { cwd: root }
    );
  }
  if (lstatSafe(join(root, 'node_modules', 'react-native-nitro-modules'))) {
    execFileSync(
      process.execPath,
      [new URL('./patch-nitro-jsi-install.js', import.meta.url).pathname],
      { cwd: root }
    );
  }
}

/**
 * The packages this tree's package.json declares that the install at `modules` does not hold,
 * read by the same helper provisioning reads, so the two cannot disagree about what is declared.
 */
function declaredMissing(modules) {
  const manifest = join(root, 'package.json');
  if (!lstatSafe(manifest)) return [];
  const helper = join(dirname(fileURLToPath(import.meta.url)), 'declared-missing.mjs');
  const out = execFileSync(process.execPath, [helper, manifest, modules], { encoding: 'utf8' });
  return out.split('\n').filter(Boolean);
}

function isContainer(entry) {
  return entry.startsWith('@') || entry === '.bin';
}

function flag(name) {
  const at = argv.indexOf(name);
  return at === -1 ? null : argv[at + 1];
}

/** The checkout the shared git directory lives in, or null outside a repository. */
function mainCheckout(from) {
  try {
    const common = execFileSync(
      'git',
      ['rev-parse', '--path-format=absolute', '--git-common-dir'],
      { cwd: from, env: GIT_ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    ).trim();
    return dirname(common);
  } catch {
    return null;
  }
}

function lstatSafe(path) {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
}

function realpathSafe(path) {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}
