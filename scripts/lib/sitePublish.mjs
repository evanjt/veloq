// The last step of the website's publish: joins the docs output and the connect page, each built
// by a job of its own, and refuses a pair that does not hold the line between them.
//
// The connect page keeps the athlete's link keys in the browser's storage for its origin, and
// the docs and the pages in site/static/ share that origin. So nothing but the connect build
// may write at or under `connect/`, and the connect files must be the bytes their own build
// made. This module reads and copies files and installs no package, so the job that runs it
// holds no dependency to hijack.

import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/** Every file under `dir`, as `/` separated paths relative to it, in a fixed order. */
function filesUnder(dir) {
  const found = [];
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else found.push(relative(dir, full).split(sep).join('/'));
    }
  };
  walk(dir);
  return found.sort();
}

const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

/** The SHA-256 of every file under `dir`, by relative path. */
export function hashTree(dir) {
  return Object.fromEntries(filesUnder(dir).map((path) => [path, sha256(join(dir, path))]));
}

/**
 * Checks the pair and writes `out` as the docs output with the connect files under `connect/`.
 * Nothing is written unless every check passes. `manifest` is what `hashTree` made of the
 * connect output in its own job.
 */
export function joinSite({ docsDir, connectDir, manifest, out }) {
  const taken = readdirSync(docsDir).filter((name) => name.toLowerCase() === 'connect');
  if (taken.length > 0) {
    throw new Error(
      `the docs output holds ${taken.join(', ')}, which only the connect build may write`
    );
  }

  if (!existsSync(join(docsDir, '.well-known', 'security.txt'))) {
    throw new Error(
      'the docs output holds no .well-known/security.txt, which the artifact upload drops unless it keeps hidden files'
    );
  }

  const expected = Object.keys(manifest);
  if (expected.length === 0) throw new Error('the connect manifest is empty');
  const actual = hashTree(connectDir);
  const problems = [];
  for (const path of expected) {
    if (!(path in actual)) problems.push(`${path} is missing`);
    else if (actual[path] !== manifest[path]) problems.push(`${path} changed after its build`);
  }
  for (const path of Object.keys(actual)) {
    if (!(path in manifest)) problems.push(`${path} is not in the connect manifest`);
  }
  if (problems.length > 0)
    throw new Error(`the connect files differ from their build: ${problems.join('; ')}`);

  if (existsSync(out)) rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  cpSync(docsDir, out, { recursive: true });
  cpSync(connectDir, join(out, 'connect'), { recursive: true });
}
