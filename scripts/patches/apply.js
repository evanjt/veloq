#!/usr/bin/env node
// Applies every install patch in the registry to the installation under the working directory,
// in registry order, stopping at the first that cannot be applied. `postinstall` runs this.
//
// `--check` writes nothing. It names each checked patch that a package the installation holds
// lacks, and exits 1 when there is one. Only the checked patches run in this mode, because the
// others have no check mode of their own and would write while checking.
const fs = require('node:fs');
const path = require('node:path');
const registry = require('./registry');

const root = process.cwd();

if (process.argv.includes('--check')) {
  let missing = 0;
  for (const entry of registry) {
    if (!entry.checked || !fs.existsSync(path.join(root, 'node_modules', entry.package))) continue;
    try {
      entry.applyPatch(root, true);
    } catch (error) {
      missing += 1;
      console.error(`patch-${entry.id}: ${error.message}`);
    }
  }
  process.exit(missing === 0 ? 0 : 1);
}

for (const entry of registry) {
  try {
    entry.applyPatch(root);
  } catch (error) {
    console.error(`patch-${entry.id}: ${error.message}`);
    process.exit(1);
  }
}
