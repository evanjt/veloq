#!/usr/bin/env node
// The vendored decoders are published releases with the files in vendor/patches applied, so
// reversing those files over the tree has to give back exactly the upstream files recorded in
// vendor/upstream.sha256. A change made to a vendored source and not put in a patch file is
// dropped by vendor/refresh.sh, and this names the file it would drop.
//
// Usage: node scripts/check-vendor-patches.mjs [root]
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve(process.argv[2] ?? '.');
const vendor = join(root, 'modules/veloqrs/rust/vendor');
const patches = readdirSync(join(vendor, 'patches'))
  .filter((name) => name.endsWith('.patch'))
  .sort();

const recorded = readFileSync(join(vendor, 'upstream.sha256'), 'utf8')
  .split('\n')
  .filter((line) => line && !line.startsWith('#'))
  .map((line) => line.split(/\s+/))
  .filter(([, path]) => !path.endsWith('.crate'));

const work = mkdtempSync(join(tmpdir(), 'veloq-vendor-'));
let failed = false;
try {
  for (const crate of ['lzma-rust2', 'sevenz-rust2']) {
    cpSync(join(vendor, crate), join(work, crate), { recursive: true });
  }
  for (const name of [...patches].reverse()) {
    const result = spawnSync(
      'patch',
      ['-R', '-p1', '--no-backup-if-mismatch', '-s', '-i', join(vendor, 'patches', name)],
      { cwd: work, encoding: 'utf8' }
    );
    if (result.status !== 0) {
      console.error(
        `check-vendor-patches: ${name} does not reverse over vendor/\n${result.stdout}`
      );
      failed = true;
    }
  }
  for (const [hash, path] of recorded) {
    let actual;
    try {
      actual = createHash('sha256')
        .update(readFileSync(join(work, path)))
        .digest('hex');
    } catch {
      actual = 'missing';
    }
    if (actual !== hash) {
      console.error(
        `check-vendor-patches: ${path} without the patches is not the recorded upstream file; ` +
          'a change to it is missing from vendor/patches'
      );
      failed = true;
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
if (failed) process.exit(1);
console.log(`check-vendor-patches: ${patches.length} patch files over ${recorded.length} files`);
