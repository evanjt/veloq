#!/usr/bin/env node
// Every style property class, held to its owner in `src/theme`, in one pass over `src`.
//
// `scripts/lib/styleValues.mjs` lists every class and its owner. The ESLint
// scale rules refuse a literal colour, font size, spacing and radius outright;
// the classes below them were written by hand at hundreds of sites before any
// guard existed, so refusing them would fail every commit. Each is a ratchet,
// the shape `lint-rgba-literals.mjs` uses: `scripts/baselines/style-literal-baseline.json`
// holds, per class, the count each file still carries. A file above its
// baseline fails, a file the baseline never listed fails, and a file the tree
// has already beaten fails with the command that lowers it, so ground a sweep
// takes cannot be given away again.
//
// With no `--class` every ratcheted class runs over one read and one parse of each file, and a
// class that fails is printed under its own name with its `catches` line. `--class` runs one.
//
// `--lower` is the lander's mode, run by `lower-style-baselines.mjs` before the
// gates: a tree above its baseline still fails and nothing is written, and a
// tree that only beat it has the beaten keys written down to what it holds,
// each named on a `lowered <key>` line, and passes.
//
// `--class font-weight` also refuses a weight of 500 or 800 anywhere under
// `src/`, the theme included, held at its own count under
// `font-weight-off-scale`, which stands at zero.
//
// A class may name its own ratchet file with `baseline`, under `scripts/`, in place of the
// shared `style-literal-baseline.json`.
//
// `--class size` also reads `scripts/style-size-geometry.json` (`--geometry` names another):
// a file drawing geometry only it draws holds exactly the sizes listed there, each listing
// with its reason. A size past the listing counts against the baseline as any other, and a
// listing above what the file holds, or one with no reason, fails, so the list only shrinks.
//
// Usage: node scripts/lint-style-literals.mjs [--class <name>] [--root <dir>]
//        [--baseline <file>] [--geometry <file>] [--write | --lower] [--list]

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { refuseEmptyListing, treeSources } from './lib/indexedSources.mjs';
import {
  STYLE_CLASSES,
  judgedFor,
  literalSites,
  offScaleWeightSites,
  parse,
} from './lib/styleValues.mjs';
import { guardRoot } from './lib/guardArgs.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const flag = (name) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
};

const ROOT = guardRoot(import.meta.url);
const CLASS = flag('--class');
const WRITE = process.argv.includes('--write');
const LIST = process.argv.includes('--list');
const LOWER = process.argv.includes('--lower');

const ratcheted = STYLE_CLASSES.filter((c) => c.guard === 'lint:style-literals');
const selected = CLASS === undefined ? ratcheted : ratcheted.filter((c) => c.name === CLASS);
if (selected.length === 0) {
  console.error(
    `lint-style-literals: --class takes one of ${ratcheted.map((c) => c.name).join(', ')}`
  );
  process.exit(2);
}

const OFF_SCALE = 'font-weight-off-scale';
const baselineFileOf = (cls) =>
  resolve(
    flag('--baseline') ?? join(HERE, 'baselines', cls.baseline ?? 'style-literal-baseline.json')
  );
const has = (name) => selected.some((c) => c.name === name);

/** Per file, the sizes it draws that are its own geometry, and why. */
let geometry = {};
const geometryProblems = [];
if (has('size')) {
  const file = resolve(flag('--geometry') ?? join(HERE, 'style-size-geometry.json'));
  try {
    geometry = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    console.error(`style size guard: cannot read ${file}: ${error.message}`);
    process.exit(1);
  }
  for (const [rel, listing] of Object.entries(geometry)) {
    if (!listing?.reason?.trim()) geometryProblems.push(`${rel} is listed with no reason`);
  }
}

const sources = treeSources(ROOT, ['src']);
refuseEmptyListing(sources, 'style literals guard');

/** The counts by baseline key, then file, and the sites behind them. */
const counts = {};
const sites = {};
/** The class each baseline key belongs to. */
const classOf = {};
for (const c of selected) {
  counts[c.name] = {};
  sites[c.name] = {};
  classOf[c.name] = c;
}
const offScaleOn = has('font-weight');
if (offScaleOn) {
  counts[OFF_SCALE] = {};
  sites[OFF_SCALE] = {};
  classOf[OFF_SCALE] = selected.find((c) => c.name === 'font-weight');
}

let parsed = 0;
for (const [rel, bytes] of sources) {
  if (!/\.tsx?$/.test(rel)) continue;
  const judging = selected.filter((c) => judgedFor(c.name, rel));
  const offScaleScope = offScaleOn && !/(^|\/)(__tests__|__mocks__)\//.test(rel);
  if (judging.length === 0 && !offScaleScope) continue;
  const sf = parse(rel, bytes.toString('utf8'));
  parsed += 1;
  for (const { name } of judging) {
    const all = literalSites(sf, name);
    const allowed = name === 'size' ? (geometry[rel]?.sites ?? 0) : 0;
    if (allowed > all.length) {
      geometryProblems.push(
        `${rel} holds ${all.length} sizes and is listed for ${allowed}: lower its listing`
      );
    }
    const found = allowed > 0 ? all.slice(allowed) : all;
    if (found.length > 0) {
      counts[name][rel] = found.length;
      sites[name][rel] = found;
    }
  }
  if (offScaleScope && !/\.test\.tsx?$/.test(rel)) {
    const found = offScaleWeightSites(sf);
    if (found.length > 0) {
      counts[OFF_SCALE][rel] = found.length;
      sites[OFF_SCALE][rel] = found;
    }
  }
}

for (const rel of Object.keys(geometry)) {
  if (!sources.has(rel)) geometryProblems.push(`${rel} holds 0 sizes and is listed: remove it`);
}
// A listing that is off fails the size class alone: the other classes are still judged, and
// `--lower` leaves the size baseline as it was.
const geometryOff = geometryProblems.length > 0 && !LIST;
if (geometryOff) {
  console.error('The size geometry listing in scripts/style-size-geometry.json is off:\n');
  for (const problem of geometryProblems) console.error(`  ${problem}`);
  if (WRITE) process.exit(1);
}

const sorted = (record) =>
  Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b)));
const total = (record) => Object.values(record).reduce((a, b) => a + b, 0);

if (LIST) {
  for (const key of Object.keys(sites)) {
    for (const [file, found] of Object.entries(sorted(sites[key]))) {
      for (const site of found) console.log(`${file}:${site.line}  ${site.text}`);
    }
  }
  process.exit(0);
}

console.log(`style literals: parsed ${parsed} source files`);

/** The ratchet files read so far, by path. */
const baselines = new Map();
const baselineOf = (file) => {
  if (!baselines.has(file)) {
    try {
      baselines.set(file, JSON.parse(readFileSync(file, 'utf8')));
    } catch (error) {
      if (!WRITE) {
        console.error(`style literals guard: cannot read ${file}: ${error.message}`);
        process.exit(1);
      }
      baselines.set(file, {});
    }
  }
  return baselines.get(file);
};
const flush = () => {
  for (const [file, next] of baselines) {
    writeFileSync(file, JSON.stringify(sorted(next), null, 2) + '\n');
  }
};

if (WRITE) {
  for (const key of Object.keys(counts)) {
    const file = baselineFileOf(classOf[key]);
    baselineOf(file)[key] = sorted(counts[key]);
    console.log(
      `style ${key} baseline written: ${total(counts[key])} across ${Object.keys(counts[key]).length} files`
    );
  }
  flush();
  process.exit(0);
}

/** Per key, the files above the baseline and the files below it. */
const judgedKeys = Object.keys(counts).map((key) => {
  const allowed = baselineOf(baselineFileOf(classOf[key]))[key] ?? {};
  const over = [];
  const under = [];
  for (const [file, n] of Object.entries(counts[key])) {
    const ceiling = allowed[file] ?? 0;
    if (n > ceiling) over.push([file, n, ceiling]);
    else if (n < ceiling) under.push([file, n, ceiling]);
  }
  for (const file of Object.keys(allowed)) {
    if (!(file in counts[key])) under.push([file, 0, allowed[file]]);
  }
  return { key, cls: classOf[key], over, under };
});

const reportOver = ({ key, cls, over }) => {
  const instead =
    key === OFF_SCALE
      ? 'a weight of 400, 600 or 700: a 500 resolves to 400 or 600 by platform, and nothing is drawn above 700'
      : cls.instead;
  console.error(`style-literals: ${key}: ${cls.catches}\n`);
  console.error(`A hand-written ${key} value above the baseline. Use ${instead}.\n`);
  for (const [file, n, ceiling] of over) {
    console.error(`  ${file}  ${n}, baseline ${ceiling}`);
    for (const site of sites[key][file]) console.error(`    ${file}:${site.line}  ${site.text}`);
  }
};

if (LOWER) {
  // A class above its baseline is left for the gate and lowers nothing; the others lower.
  const aboveClasses = new Set(judgedKeys.filter((j) => j.over.length > 0).map((j) => j.cls.name));
  if (geometryOff) aboveClasses.add('size');
  for (const j of judgedKeys) if (j.over.length > 0) reportOver(j);
  const beaten = judgedKeys.filter((j) => j.under.length > 0 && !aboveClasses.has(j.cls.name));
  for (const { key, cls } of beaten) {
    baselineOf(baselineFileOf(cls))[key] = sorted(counts[key]);
  }
  if (beaten.length > 0) flush();
  for (const { key } of beaten) console.log(`lowered ${key}`);
  process.exit(aboveClasses.size > 0 ? 1 : 0);
}

let failed = geometryOff;
for (const j of judgedKeys) {
  const { key, cls, over, under } = j;
  if (over.length === 0 && under.length === 0) {
    console.log(`style ${key} guard: ${total(counts[key])} sites, all at baseline.`);
    continue;
  }
  failed = true;
  if (over.length > 0) reportOver(j);
  if (under.length > 0) {
    console.error(
      `\nstyle-literals: ${key}: the tree has beaten its ${key} baseline. Lower it, so the ground stays taken:`
    );
    for (const [file, n, ceiling] of under) console.error(`  ${file}  ${n}, baseline ${ceiling}`);
    console.error(`\n  node scripts/lint-style-literals.mjs --class ${cls.name} --write`);
  }
}
process.exit(failed ? 1 : 0);
