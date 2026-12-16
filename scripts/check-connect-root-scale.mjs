#!/usr/bin/env node
// The connect page sizes everything in rem from a fluid root, so the browser's own font setting,
// its zoom and the athlete's text size choice all reach every length.
//
// Checked in web/connect/connect.css: the root font size is a clamp of a percent minimum, a
// viewport-width plus rem preferred term and a percent maximum, holds no pixel length and is
// multiplied by `var(--text-scale, 1)`, and the smaller text size sets a multiplier under 1 and
// the larger one over 1. Checked in web/connect/tokens.generated.css: every web type, size,
// radius and layout length is written in rem.
//
// Usage: node scripts/check-connect-root-scale.mjs [--root <repo>]

import { resolve } from 'node:path';

import { trackedText } from './lib/indexedSources.mjs';

const rootFlag = process.argv.indexOf('--root');
const root = resolve(rootFlag === -1 ? '.' : process.argv[rootFlag + 1]);
const css = trackedText(root, 'web/connect/connect.css');
const tokens = trackedText(root, 'web/connect/tokens.generated.css');
if (css === undefined || tokens === undefined) {
  console.error(
    'check-connect-root-scale: web/connect/connect.css or tokens.generated.css is not tracked'
  );
  process.exit(1);
}

const failures = [];

const declaration = /html\s*\{[^}]*font-size:\s*([^;]+);/.exec(css)?.[1].trim() ?? '';
const terms = /clamp\(([^()]+)\)/.exec(declaration)?.[1].split(',') ?? [];
if (terms.length !== 3) {
  failures.push('connect.css: the root font size is not a clamp of three terms');
} else {
  const [min, preferred, max] = terms.map((term) => term.trim());
  if (!/^[\d.]+%$/.test(min) || !/^[\d.]+%$/.test(max)) {
    failures.push('connect.css: the root clamp bounds are not percentages');
  }
  const parts = preferred.split('+').map((term) => term.trim());
  if (parts.length !== 2 || !/^[\d.]+vw$/.test(parts[0]) || !/^[\d.]+rem$/.test(parts[1])) {
    failures.push('connect.css: the root clamp preferred term is not viewport width plus rem');
  }
}
if (/px/.test(declaration)) failures.push('connect.css: the root font size holds a pixel length');
if (!/\*\s*var\(--text-scale,\s*1\)/.test(declaration)) {
  failures.push('connect.css: the root font size is not scaled by var(--text-scale, 1)');
}

const multiplier = (choice) =>
  Number(
    new RegExp(
      `html\\[data-text-size=['"]${choice}['"]\\]\\s*\\{[^}]*--text-scale:\\s*([\\d.]+)`
    ).exec(css)?.[1]
  );
const smaller = multiplier('smaller');
const larger = multiplier('larger');
if (!(smaller > 0 && smaller < 1))
  failures.push('connect.css: the smaller text size is not a multiplier in (0, 1)');
if (!(larger > 1)) failures.push('connect.css: the larger text size is not a multiplier over 1');

const lengths = tokens
  .split('\n')
  .filter((line) => /^\s*--web-(type-[a-zA-Z]+-(size|line)|size|radius|layout)-/.test(line));
if (lengths.length === 0) failures.push('tokens.generated.css: no web scale token found');
for (const line of lengths) {
  if (/px/.test(line)) failures.push(`tokens.generated.css: a pixel length: ${line.trim()}`);
}

if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('check-connect-root-scale: the root size and web scale tokens are in rem');
