#!/usr/bin/env node
// The connect page bundles app modules that import names from `@/theme`, which the build resolves
// to web/connect/theme.ts. A name the app's theme index exports and the subset lacks only fails
// when the page is bundled, so this builds it into a scratch directory and fails on any error.
//
// The same build is measured against web/connect/budgets.json: a ceiling in gzip bytes for each
// part of the page's first open, and for their sum. A part over its ceiling, or a built file no
// part claims, fails. A ceiling keeps headroom over its measured size, so a small change passes.
// A change that removes more weight than that headroom lowers its ceiling in the same commit.
// `--print` writes a budget table with that headroom instead of checking.
//
// The disk is read on purpose: esbuild bundles the page's sources from the working tree, and the
// budgets are read from that same tree so both describe one build. Bundling the index would mean
// exporting the tracked files to a scratch tree first, which the page build does not do.

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildConnectPage } from './build-connect-page.mjs';
import { ceilingTable, checkBudgets } from './lib/connectBudgets.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(tmpdir(), 'connect-page-'));
try {
  const { metafile } = await buildConnectPage({ root: ROOT, out });
  const budgets = JSON.parse(readFileSync(join(ROOT, 'web/connect/budgets.json'), 'utf8'));
  const { sizes, problems } = checkBudgets({ dir: out, metafile, budgets });
  if (process.argv.includes('--print')) {
    console.log(JSON.stringify(ceilingTable(sizes), null, 2));
  } else if (problems.length) {
    console.error(`the connect page's first open is over budget:\n${problems.join('\n')}`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(
    `the connect page does not build:\n${error instanceof Error ? error.message : error}`
  );
  process.exitCode = 1;
} finally {
  rmSync(out, { recursive: true, force: true });
}
