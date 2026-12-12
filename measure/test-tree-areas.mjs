#!/usr/bin/env node
// Where the unit under each Jest suite lives, by import, per directory of src/__tests__.
//
// A suite's unit is the imported source module whose basename its own stem starts with. Without
// such a match its area is read from every source module it imports. An area is one feature
// (`features/<name>`), `shared/<name>`, or a top-level directory of src. A suite is `one-area`
// when that reading names a single area, `feature+shared` when it names one feature beside
// shared or top-level code, `multi-feature` when it names several features, and `no-source`
// when it imports nothing from src outside the test tree.
//
// Usage: node measure/test-tree-areas.mjs [--json] [--list DIR]

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';

const json = process.argv.includes('--json');
const listAt = process.argv.indexOf('--list');
const listDir = listAt === -1 ? null : process.argv[listAt + 1];

const tracked = execFileSync('git', ['ls-files', 'src', 'modules', 'web', 'scripts', 'plugins'], {
  encoding: 'utf8',
  maxBuffer: 1 << 28,
})
  .split('\n')
  .filter(Boolean);
const trackedSet = new Set(tracked);
const tests = tracked.filter((p) => /(^|\/)__tests__\/.*\.test\.tsx?$/.test(p));

const stemOf = (p) =>
  p
    .split('/')
    .pop()
    .replace(/\.test\.tsx?$/, '')
    .replace(/\.(vault|dom|browser)$/, '');

function resolve(spec, from) {
  const base = spec.startsWith('@/')
    ? join('src', spec.slice(2))
    : normalize(join(dirname(from), spec));
  for (const tail of ['', '.ts', '.tsx', '.js', '.mjs', '/index.ts', '/index.tsx']) {
    if (trackedSet.has(base + tail)) return base + tail;
  }
  return existsSync(base) ? base : null;
}

function areaOf(path) {
  const parts = path.split('/');
  if (parts[0] !== 'src') return parts[0];
  if (parts[1] === 'features' || parts[1] === 'shared') return `${parts[1]}/${parts[2]}`;
  return parts[1];
}

function classify(path) {
  const text = readFileSync(path, 'utf8');
  const imports = [];
  for (const m of text.matchAll(
    /(?:\bfrom|\brequire\(|\bimport\()\s*['"]((?:@\/|\.{1,2}\/)[^'"]+)['"]/g
  )) {
    const target = resolve(m[1], path);
    if (target && !target.includes('__tests__/') && !target.includes('__mocks__/'))
      imports.push(target);
  }
  if (imports.length === 0) return { kind: 'no-source', areas: [] };
  const stem = stemOf(path).toLowerCase();
  const named = imports
    .map((t) => ({
      t,
      base: t
        .split('/')
        .pop()
        .replace(/\.(tsx?|m?js)$/, '')
        .toLowerCase(),
    }))
    .filter(({ base }) => base.length >= 4 && base !== 'index' && stem.startsWith(base))
    .sort((a, b) => b.base.length - a.base.length)[0];
  if (named) return { kind: 'one-area', areas: [areaOf(named.t)], unit: named.t, named: true };
  const areas = [...new Set(imports.map(areaOf))];
  if (areas.length === 1)
    return { kind: 'one-area', areas, unit: imports.length === 1 ? imports[0] : null };
  const features = areas.filter((a) => a.startsWith('features/'));
  if (features.length === 1) return { kind: 'feature+shared', areas: features };
  if (features.length === 0) return { kind: 'shared-mix', areas };
  return { kind: 'multi-feature', areas: features };
}

const dirOf = (p) => {
  if (!p.startsWith('src/__tests__/'))
    return `co-located ${p.split('/__tests__/')[0].split('/').slice(0, 3).join('/')}`;
  const rest = p.slice('src/__tests__/'.length).split('/');
  return rest.length === 1 ? '(root)' : rest[0];
};

const rows = new Map();
const mirror = new Map();
for (const p of tests) {
  const dir = dirOf(p);
  const c = classify(p);
  const row = rows.get(dir) ?? {
    total: 0,
    'one-area': 0,
    named: 0,
    'feature+shared': 0,
    'shared-mix': 0,
    'multi-feature': 0,
    'no-source': 0,
    areas: {},
  };
  row.total += 1;
  row[c.kind] += 1;
  if (c.named) row.named += 1;
  if (c.kind === 'one-area' || c.kind === 'feature+shared') {
    row.areas[c.areas[0]] = (row.areas[c.areas[0]] ?? 0) + 1;
  }
  rows.set(dir, row);
  if (c.unit && c.unit.startsWith('src/')) {
    const target = `src/__tests__/${dirname(c.unit).slice(4)}/${p.split('/').pop()}`;
    mirror.set(target, [...(mirror.get(target) ?? []), p]);
  }
  if (listDir && dir === listDir) console.log(`${c.kind}\t${c.areas.join(',')}\t${p}`);
}

if (listDir) process.exit(0);
if (json) {
  console.log(JSON.stringify(Object.fromEntries(rows), null, 2));
  process.exit(0);
}
const pct = (n, d) => `${((100 * n) / d).toFixed(0)}%`;
console.log(
  'directory\tsuites\tone-area\t(named unit)\tfeature+shared\tshared-mix\tmulti-feature\tno-source\ttop areas'
);
for (const [dir, r] of [...rows].sort((a, b) => b[1].total - a[1].total)) {
  const top = Object.entries(r.areas)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([a, n]) => `${a} ${n}`)
    .join(', ');
  console.log(
    [
      dir,
      r.total,
      `${r['one-area']} ${pct(r['one-area'], r.total)}`,
      r.named,
      r['feature+shared'],
      r['shared-mix'],
      r['multi-feature'],
      r['no-source'],
      top,
    ].join('\t')
  );
}
const collisions = [...mirror].filter(([, from]) => from.length > 1);
const already = [...mirror].filter(([to, from]) => from.includes(to)).length;
console.log(
  `\nmirror targets: ${mirror.size} from ${[...mirror.values()].flat().length} suites with a resolved unit, ${already} already at their mirrored path, ${collisions.length} name collisions`
);
