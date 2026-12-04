#!/usr/bin/env node
// Prints the packages a package.json declares that an install does not hold,
// one per line, sorted. Nothing is printed when the install holds them all.
//
//   node scripts/declared-missing.mjs <package.json> <node_modules>
//
// Only `dependencies` and `devDependencies` are read: those are installed on
// every platform, where `optionalDependencies` are not. A package counts as held
// when its directory has a package.json, which every published package carries.
// Provisioning reads this from both places that link an install, so a tree whose
// install lacks a declared package is refused by name, not at the type check.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const [manifest, modules] = process.argv.slice(2);
if (!manifest || !modules) {
  console.error('usage: node scripts/declared-missing.mjs <package.json> <node_modules>');
  process.exit(2);
}

const { dependencies = {}, devDependencies = {} } = JSON.parse(readFileSync(manifest, 'utf8'));
const declared = [...new Set([...Object.keys(dependencies), ...Object.keys(devDependencies)])];

for (const name of declared.sort()) {
  if (!existsSync(join(modules, name, 'package.json'))) console.log(name);
}
