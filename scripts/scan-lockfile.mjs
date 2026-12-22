#!/usr/bin/env node
// Writes the lockfile a cargo-audit scan reads, with each path-patched crate given its registry
// source line. See scripts/lib/scan-lockfile.js for why the scan needs it.
//
// Usage: node scripts/scan-lockfile.mjs <manifest> <lockfile> <output>

import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const { scanLockfile } = createRequire(import.meta.url)('./lib/scan-lockfile.js');

const [manifestPath, lockPath, outPath] = process.argv.slice(2);
if (!manifestPath || !lockPath || !outPath) {
  console.error('usage: scan-lockfile.mjs <manifest> <lockfile> <output>');
  process.exit(2);
}

const scanned = scanLockfile(readFileSync(lockPath, 'utf8'), readFileSync(manifestPath, 'utf8'));
writeFileSync(outPath, scanned);
