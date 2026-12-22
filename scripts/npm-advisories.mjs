#!/usr/bin/env node
// Judges `npm audit --json` reports for the npm lockfiles the app, Connect, the
// auth worker and the map renderer are built from. The policy is read from
// config/npm-advisories.json; the rules are in scripts/lib/npm-advisories.js.
//
// Usage:
//   node scripts/npm-advisories.mjs judge <label=report.json>...
//   node scripts/npm-advisories.mjs compare <label=base.json> <label=head.json>
//   node scripts/npm-advisories.mjs renderer <dir> [generated-module]
//
// `judge` exits 1 when any advisory fails and 2 when a report cannot be read.
// `compare` fails only for a failing advisory the base report lacks.
// `renderer` writes the package.json and lockfile that scan the pinned renderer,
// from the generated module at the repository root or the one given.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const {
  judge,
  newFailing,
  parsePolicy,
  rendererManifest,
  rendererVersion,
} = require('./lib/npm-advisories.js');

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const GENERATED_RENDERER = 'src/features/maps/assets/maplibreRenderer.generated.ts';

const today = () => new Date().toISOString().slice(0, 10);

function policy() {
  return parsePolicy(JSON.parse(readFileSync(join(root, 'config/npm-advisories.json'), 'utf8')));
}

/** `label=path` read as a parsed report under its label. */
function readLabelled(arg) {
  const eq = arg.indexOf('=');
  if (eq <= 0) throw new Error(`expected label=path, got ${arg}`);
  const label = arg.slice(0, eq);
  const report = JSON.parse(readFileSync(arg.slice(eq + 1), 'utf8'));
  return { label, report };
}

function judgeAll(args) {
  const rules = policy();
  let failed = false;
  for (const arg of args) {
    const { label, report } = readLabelled(arg);
    const result = judge(report, rules, today(), label);
    for (const o of result.observed) {
      console.log(`observed ${label} ${o.pkg} ${o.id} ${o.severity} (${o.why})`);
    }
    for (const f of result.failing) {
      console.error(`FAIL ${label} ${f.pkg} ${f.id} ${f.severity} (${f.why}) ${f.url}`);
      failed = true;
    }
  }
  return failed ? 1 : 0;
}

function compareReports([baseArg, headArg]) {
  const base = readLabelled(baseArg);
  const head = readLabelled(headArg);
  if (base.label !== head.label) throw new Error('compare needs the same label on both reports');
  const added = newFailing(base.report, head.report, policy(), today(), head.label);
  for (const key of added) console.error(`FAIL ${head.label} ${key} brought in by this change`);
  if (added.length === 0) console.log(`No new failing advisory in ${head.label}.`);
  return added.length === 0 ? 0 : 1;
}

function writeRenderer(dir, source = join(root, GENERATED_RENDERER)) {
  const version = rendererVersion(readFileSync(source, 'utf8'));
  const { packageJson, lock } = rendererManifest(version);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), `${JSON.stringify(packageJson, null, 2)}\n`);
  writeFileSync(join(dir, 'package-lock.json'), `${JSON.stringify(lock, null, 2)}\n`);
  console.log(`maplibre-gl ${version} written to ${dir}`);
  return 0;
}

function main(argv) {
  const [command, ...args] = argv;
  try {
    if (command === 'judge' && args.length > 0) return judgeAll(args);
    if (command === 'compare' && args.length === 2) return compareReports(args);
    if (command === 'renderer' && (args.length === 1 || args.length === 2)) {
      return writeRenderer(...args);
    }
    console.error(
      'usage: npm-advisories.mjs judge <label=report>... | compare <base> <head> | renderer <dir> [module]'
    );
    return 2;
  } catch (error) {
    console.error(`npm-advisories: ${error.message}`);
    return 2;
  }
}

process.exit(main(process.argv.slice(2)));
