#!/usr/bin/env node
// Every numeric field the link schema carries declares its unit, except the fields listed in
// scripts/lib/linkSchemaUnitless.json.
//
// A client that does not run the page's formatting code reads each unit from schema.json. A new
// numeric field without a unit is named here and refused until it declares one in the engine
// or is added to the list; a listed field that has since gained a unit is refused until it is
// taken off, so the list only shrinks.
//
// Usage: node scripts/check-link-schema-units.mjs [--root DIR]

import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const rootArg = process.argv.indexOf('--root');
const root = resolve(rootArg < 0 ? '.' : process.argv[rootArg + 1]);

const unitless = JSON.parse(readFileSync(join(root, 'web/connect/schema.json'), 'utf8')).unitless;
const allowed = JSON.parse(readFileSync(join(root, 'scripts/lib/linkSchemaUnitless.json'), 'utf8'));

const unlisted = unitless.filter((name) => !allowed.includes(name));
const stale = allowed.filter((name) => !unitless.includes(name));

if (unlisted.length) {
  console.error(
    `Numeric fields with no unit, declared in the engine beside the field or listed in scripts/lib/linkSchemaUnitless.json: ${unlisted.join(', ')}`
  );
}
if (stale.length) {
  console.error(
    `Fields listed as unitless that now declare a unit, to be removed from scripts/lib/linkSchemaUnitless.json: ${stale.join(', ')}`
  );
}
if (unlisted.length || stale.length) process.exit(1);
