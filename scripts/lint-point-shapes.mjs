#!/usr/bin/env node
// A track point has one type, and two kinds of copy stop following it. This guard
// refuses both, outside modules/veloqrs/src/coords.ts, which owns the point:
//
// - A local declaration named `LatLng`, `GpxPoint` or `RawGpsPoint`. A copy with
//   the same fields stops following the owner when a field is added or renamed,
//   so the decoder and the screen type their points apart. Import `type LatLng`
//   from `@/shared/geo/polyline`. A fix-shaped point, such as a live recording
//   position, is a different fact and takes a different name.
// - A bare `{ lat: number; lng: number }`, inline or as a structural type. The
//   lat/lng point is declared once, as `LatLngShort`, and every structural copy
//   typechecks against the others, so a change to one is honoured nowhere else.
//   A record that carries `lat` and `lng` beside other fields is not a point and
//   is left alone. Tests, mocks and generated code are not judged for this copy.

import { refuseEmptyListing, treeSources } from './lib/indexedSources.mjs';
import { guardRoot } from './lib/guardArgs.mjs';

const ROOT = guardRoot(import.meta.url);

const OWNER = 'modules/veloqrs/src/coords.ts';
const ROOTS = ['src', 'modules/veloqrs/src'];
// A declaration is an `interface`, or a `type` alias with `=`. A `type LatLng,`
// inside an import list is a use of the owner's type, and is not judged.
const DECLARATION =
  /^\s*(?:export\s+)?(?:interface\s+(?:LatLng|GpxPoint|RawGpsPoint)\b|type\s+(?:LatLng|GpxPoint|RawGpsPoint)\b\s*(?:<[^>]*>\s*)?=)/;
const STRUCTURAL =
  /\{\s*(?:lat\s*:\s*number\s*[;,]\s*lng|lng\s*:\s*number\s*[;,]\s*lat)\s*:\s*number\s*[;,]?\s*\}/g;
const NOT_STRUCTURAL = /(^|\/)(__tests__|__mocks__|generated|node_modules)\//;

function declaredLocally(rel, text) {
  if (rel === OWNER) return [];
  const lines = [];
  text.split('\n').forEach((line, n) => {
    if (DECLARATION.test(line)) lines.push(n + 1);
  });
  return lines;
}

function structuralCopies(rel, text) {
  if (rel === OWNER || NOT_STRUCTURAL.test(rel)) return [];
  return [...text.matchAll(STRUCTURAL)].map(
    (match) => text.slice(0, match.index).split('\n').length
  );
}

const tracked = treeSources(ROOT, ROOTS);
refuseEmptyListing(tracked, 'Point shape guard');

const declared = [];
const inline = [];
for (const [rel, bytes] of tracked) {
  if (!/\.(ts|tsx)$/.test(rel)) continue;
  const text = bytes.toString('utf8');
  for (const line of declaredLocally(rel, text)) declared.push(`${rel}:${line}`);
  for (const line of structuralCopies(rel, text)) inline.push(`${rel}:${line}`);
}

if (declared.length === 0 && inline.length === 0) {
  console.log('Point shape guard: each track point is declared once.');
  process.exit(0);
}

if (declared.length > 0) {
  console.error(
    'A track point is declared locally. Import type LatLng from @/shared/geo/polyline:\n'
  );
  for (const hit of declared) console.error(`  ${hit}`);
  console.error('');
}

if (inline.length > 0) {
  console.error(`The lat/lng point is declared outside coords.ts: ${inline.length}.\n`);
  for (const hit of inline)
    console.error(`  ${hit}  import LatLngShort instead of declaring the point`);
  console.error('');
}

process.exit(1);
