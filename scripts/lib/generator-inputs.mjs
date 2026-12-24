// The inputs the link-file generators read, and the one answer to whether a change to them leaves
// the generated files stale. `scripts/land-gate.sh` plans its `regenerate-link-files` step from
// this, and `scripts/job-check.sh` refuses a stale set from it, so the set is written here once.
//
// Usage: git diff --name-only BASE | node scripts/lib/generator-inputs.mjs [BASE]
//
// Prints `yes` when a generator input changed and `no` when none did. BASE is the ref the npm
// lockfile is compared against, and the working tree is the other side. Exits 1 on a failure, which
// the callers refuse on rather than read as `no`.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

import { gitFreeEnv } from './indexedSources.mjs';

// A path matches when one of these matches its start. The engine's Rust source, the SQL
// migrations, the manifests, the UDL and the JSON it reads all feed the generators: a doc comment
// alone moves a UniFFI checksum, and a migration file moves the fresh-install schema golden. The
// Rust lockfile pins the UniFFI version, and the bindings' own settings file sets what the
// generated TypeScript holds.
//
// The tracematch submodule pin is left out on purpose. The generators read the engine's own
// source. tracematch reaches the bindings only through the engine's `uniffi::remote` mirrors of
// its records, which the compiler checks field by field, so a change to tracematch fails the build
// before it can leave a generated file stale. The methods and vectors read the engine's remote
// protocol and the link crate, and neither depends on tracematch.
export const PATH_PATTERNS = [
  /^modules\/veloqrs\/rust\/.*(\.rs|\.sql|Cargo\.toml|\.udl|\.json)/,
  /^modules\/veloqrs\/rust\/Cargo\.lock$/,
  /^modules\/veloqrs\/rust\/veloqrs\/uniffi\.toml$/,
  /^modules\/veloqrs\/(scripts\/|package\.json)/,
  /^web\/connect\//,
  /^scripts\/(regenerate-link-files\.mjs|generate-link-schema\.mjs|build-api-reference\.mjs|docs-facts\.ts|lib\/generated-files\.txt)/,
];

// The npm lockfile changes on every install, so it is judged by the entries of the packages the
// generators run rather than by its path: the bindings generator, and the formatter the generator
// runs over the TypeScript it writes. An update of a package the generator only pulls in moves
// its own entry and not these, so it does not regenerate.
export const NPM_LOCKFILE = 'package-lock.json';
export const GENERATOR_PACKAGES = ['uniffi-bindgen-react-native', 'prettier', 'oxfmt'];

export function pathChanged(path) {
  return PATH_PATTERNS.some((pattern) => pattern.test(path));
}

// The lockfile as it stood at BASE, or null when git cannot show it there. A ref git does not know
// reads as absent too, which regenerates: the conservative side.
function lockfileAt(base) {
  let text;
  try {
    text = execFileSync('git', ['show', `${base}:${NPM_LOCKFILE}`], {
      encoding: 'utf8',
      env: gitFreeEnv(),
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return null;
  }
  return JSON.parse(text);
}

function workingLockfile() {
  if (!existsSync(NPM_LOCKFILE)) return null;
  return JSON.parse(readFileSync(NPM_LOCKFILE, 'utf8'));
}

function entryOf(lock, name) {
  return lock?.packages?.[`node_modules/${name}`] ?? null;
}

// True when a changed path is a generator input. `changed` is the list of changed paths, and `base`
// is the ref they were changed from, or null.
export function generatorInputsChanged(changed, base) {
  if (changed.some(pathChanged)) return true;
  if (!changed.includes(NPM_LOCKFILE)) return false;
  const before = base === null ? null : lockfileAt(base);
  const after = workingLockfile();
  return GENERATOR_PACKAGES.some(
    (name) => !isDeepStrictEqual(entryOf(before, name), entryOf(after, name))
  );
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const changed = readFileSync(0, 'utf8')
    .split('\n')
    .filter((line) => line !== '');
  const base = process.argv[2] || null;
  process.stdout.write(generatorInputsChanged(changed, base) ? 'yes\n' : 'no\n');
}
