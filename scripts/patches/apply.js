#!/usr/bin/env node
// Applies every install patch in the registry to the installation under the working directory,
// in registry order, stopping at the first that cannot be applied. `postinstall` runs this.
const registry = require('./registry');

for (const entry of registry) {
  try {
    entry.applyPatch(process.cwd());
  } catch (error) {
    console.error(`patch-${entry.id}: ${error.message}`);
    process.exit(1);
  }
}
