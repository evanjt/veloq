#!/usr/bin/env node
// Rewrites the files that follow from the link method table and the
// engine's exports, in the order each reads the one before:
//   1. web/connect/methods.json, rendered from `METHODS` in the engine, and its
//      copy shipped in the Python package;
//   2. examples/link/vectors.json under the engine crate, the derivations a
//      client in another language checks itself against;
//   3. the generated bindings, from the engine's exported signatures;
//   4. web/connect/schema.d.ts and web/connect/schema.json, from the others, then `fields` on
//      each row of both methods.json copies, read from schema.json;
//   5. site/static/api/index.html, the published API reference, from the schema;
//   6. site/src/facts.json, the docs facts, which read the method table.
//   7. the fresh-install schema golden, rewritten from the merged migration list.
//
// Two branches that each add a method change all three, and git merges them
// by taking one side (the `regenerated` driver in `.gitattributes`), so this
// runs after such a merge and its output is what the tree commits. The
// freshness guards stay the check that the committed files match.
//
// Usage: node scripts/regenerate-link-files.mjs

import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { gitFreeEnv } from './lib/indexedSources.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const env = gitFreeEnv();
const VECTORS = 'modules/veloqrs/rust/veloqrs/examples/link/vectors.json';

// The feature set and profile the landing gate's `cargo build` uses, so the one compile serves both.
const FEATURES = ['--features', 'synthetic'];

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: ROOT, env, encoding: 'utf8', ...options });
  if (result.error) throw new Error(`could not start ${command}: ${result.error.message}`);
  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(' ')} failed (exit ${result.status})\n${result.stderr ?? ''}`
    );
  }
  return result.stdout;
}

const methods = run(
  'cargo',
  ['run', '-q', '-p', 'veloqrs', ...FEATURES, '--example', 'link_methods_json'],
  {
    cwd: join(ROOT, 'modules/veloqrs/rust'),
    stdio: ['ignore', 'pipe', 'inherit'],
  }
);
writeFileSync(join(ROOT, 'web/connect/methods.json'), methods);
writeFileSync(join(ROOT, 'python/veloq/src/veloq/methods.json'), methods);
const vectors = run(
  'cargo',
  ['run', '-q', '-p', 'veloqrs', ...FEATURES, '--example', 'link_vectors_json'],
  {
    cwd: join(ROOT, 'modules/veloqrs/rust'),
    stdio: ['ignore', 'pipe', 'inherit'],
  }
);
writeFileSync(join(ROOT, VECTORS), vectors);
run('npm', ['run', '--silent', 'ffi:generate'], { stdio: 'inherit' });
run('node', ['scripts/generate-link-schema.mjs'], { stdio: 'inherit' });
run('node', ['scripts/add-method-fields.mjs'], { stdio: 'inherit' });
run('node', ['scripts/build-api-reference.mjs'], { stdio: 'inherit' });
// The docs facts read the method table (and the other generated files), so they follow it.
run('npx', ['tsx', 'scripts/docs-facts.ts'], { stdio: 'inherit' });
// The fresh-install schema golden stamps the migration count and lists every table, so a batch that
// adds a migration rewrites it from the merged list. Only the fresh-install test writes it; the
// upgrade tests still compare every release against it afterwards.
run(
  'cargo',
  [
    'test',
    '-q',
    '-p',
    'veloqrs',
    ...FEATURES,
    '--test',
    'migration',
    'fresh_install_matches_its_golden',
  ],
  { cwd: join(ROOT, 'modules/veloqrs/rust'), env: { ...env, UPDATE_GOLDEN: '1' }, stdio: 'inherit' }
);
